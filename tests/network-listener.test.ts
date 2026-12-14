import { describe, expect, it } from 'vitest';
import type { CachedRiderContext } from '../src/session-cache.js';
import {
  DEFAULT_CONFIG_PATH,
  findCapturedSession,
  findRiderContext,
  readNetworkListenerConfig,
  readRiderHealth,
  requireRiderSession,
} from '../src/network-listener.js';

const FAKE_COOKIE = 'sid=session-abc; jwt-session=jwt-abc';

function jsonResponse(
  body: unknown,
  init: { ok?: boolean; status?: number; statusText?: string } = {},
): Response {
  const status = init.status ?? (init.ok === false ? 500 : 200);
  return new Response(JSON.stringify(body), {
    status,
    statusText: init.statusText ?? 'OK',
    headers: { 'content-type': 'application/json' },
  });
}

describe('readNetworkListenerConfig', () => {
  it('prefers env over the config file and strips a trailing slash', async () => {
    const readFileImpl = async () =>
      JSON.stringify({ serverUrl: 'https://file.example/', token: 'file' });

    await expect(readNetworkListenerConfig({ readFileImpl, env: {} })).resolves.toEqual({
      serverUrl: 'https://file.example',
      token: 'file',
    });
    await expect(
      readNetworkListenerConfig({
        readFileImpl,
        env: { NL_SERVER_URL: 'https://env.example', NL_TOKEN: 'env-token' },
      }),
    ).resolves.toEqual({ serverUrl: 'https://env.example', token: 'env-token' });
    expect(DEFAULT_CONFIG_PATH).toMatch(/network-listener\/config\.json$/);
  });
});

describe('findCapturedSession', () => {
  it('returns the newest m.uber.com rider session', async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (url) => {
      calls.push(String(url));
      if (String(url).includes('/api/requests?')) {
        return jsonResponse({
          items: [
            { id: 1, startedAt: 100 },
            { id: 2, startedAt: 300 },
            { id: 3, startedAt: 200 },
          ],
        });
      }
      if (String(url).endsWith('/2')) {
        return jsonResponse({ id: 2, requestHeaders: { cookie: '_ua=device' } });
      }
      if (String(url).endsWith('/3')) {
        return jsonResponse({
          id: 3,
          requestHeaders: { cookie: FAKE_COOKIE, 'user-agent': 'Mozilla/5.0 captured' },
        });
      }
      return jsonResponse({ id: 1, requestHeaders: { cookie: 'sid=old' } });
    };

    const session = await findCapturedSession({
      fetchImpl,
      env: { NL_SERVER_URL: 'https://nl.example', NL_TOKEN: 'token' },
      cache: null,
      readFileImpl: async () => '{}',
    });

    expect(session).toEqual({
      cookie: FAKE_COOKIE,
      userAgent: 'Mozilla/5.0 captured',
      cityId: null,
      requestId: 3,
      capturedAt: 200,
    });
    expect(decodeURIComponent(calls[0] ?? '')).toContain('hosts=m.uber.com');
  });
});

describe('findRiderContext', () => {
  it('keeps session, last Products payment and GetStatus pickup from newest captures', async () => {
    const fetchImpl: typeof fetch = async (url) => {
      if (String(url).includes('/api/requests?')) {
        return jsonResponse({
          items: [
            { id: 10, startedAt: 300 },
            { id: 11, startedAt: 200 },
            { id: 12, startedAt: 100 },
          ],
        });
      }
      if (String(url).endsWith('/10')) {
        return jsonResponse({
          id: 10,
          requestHeaders: { cookie: FAKE_COOKIE },
          requestBody: JSON.stringify({
            operationName: 'GetStatus',
            variables: { latitude: -23.54, longitude: -46.59 },
          }),
          responseBody: JSON.stringify({
            data: {
              status: {
                city: { id: 458 },
                coordinate: { latitude: -23.5419961, longitude: -46.5926678 },
              },
            },
          }),
        });
      }
      if (String(url).endsWith('/11')) {
        return jsonResponse({
          id: 11,
          requestHeaders: { cookie: FAKE_COOKIE },
          requestBody: JSON.stringify({
            operationName: 'Products',
            variables: {
              pickup: { latitude: -23.5419961, longitude: -46.5926678 },
              payment: {
                paymentProfileUUID: 'pay-uuid-test',
                profileType: 'Personal',
                profileUUID: 'profile-uuid-test',
                uberCashToggleOn: true,
              },
            },
          }),
        });
      }
      return jsonResponse({ id: 12, requestHeaders: { cookie: '_ua=nope' } });
    };

    const context = await findRiderContext({
      fetchImpl,
      env: { NL_SERVER_URL: 'https://nl.example', NL_TOKEN: 'token' },
      cache: null,
      readFileImpl: async () => '{}',
    });

    expect(context.session?.cookie).toBe(FAKE_COOKIE);
    expect(context.pickup).toEqual({ latitude: -23.5419961, longitude: -46.5926678 });
    expect(context.cityId).toBe('458');
    expect(context.payment?.profileType).toBe('Personal');
    expect(context.payment?.paymentProfileUUID).toBe('pay-uuid-test');
  });
});

describe('findRiderContext graphql filter', () => {
  it('skips /go/_events when the list already has a path', async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (url) => {
      calls.push(String(url));
      if (String(url).includes('/api/requests?')) {
        return jsonResponse({
          items: [
            { id: 1, startedAt: 300, path: '/go/_events' },
            { id: 2, startedAt: 200, path: '/go/graphql' },
          ],
        });
      }
      if (String(url).endsWith('/1')) {
        throw new Error('should not fetch _events');
      }
      return jsonResponse({
        id: 2,
        requestHeaders: { cookie: FAKE_COOKIE },
        requestBody: JSON.stringify({
          operationName: 'Products',
          variables: {
            pickup: { latitude: -23.54, longitude: -46.59 },
            payment: { paymentProfileUUID: 'pay-uuid-test', profileType: 'Personal' },
          },
        }),
      });
    };

    const context = await findRiderContext({
      fetchImpl,
      env: { NL_SERVER_URL: 'https://nl.example', NL_TOKEN: 'token' },
      cache: null,
      readFileImpl: async () => '{}',
    });

    expect(context.session?.requestId).toBe(2);
    expect(context.payment?.paymentProfileUUID).toBe('pay-uuid-test');
    expect(calls.some((url) => url.endsWith('/1'))).toBe(false);
  });
});

describe('findRiderContext Products endpoints', () => {
  it('loads payment from NL Products endpoints when the recent list is only GetStatus', async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (url) => {
      const href = String(url);
      calls.push(href);
      if (href.includes('/api/endpoints?')) {
        return jsonResponse({
          items: [
            {
              operationName: 'GetStatus',
              requestIds: [1, 2],
            },
            {
              operationName: 'Products',
              requestIds: [50, 99],
            },
          ],
        });
      }
      if (href.includes('/api/requests?')) {
        return jsonResponse({
          items: [
            { id: 1, startedAt: 300, path: '/go/graphql' },
            { id: 2, startedAt: 200, path: '/go/graphql' },
          ],
        });
      }
      if (href.endsWith('/1') || href.endsWith('/2')) {
        return jsonResponse({
          id: href.endsWith('/1') ? 1 : 2,
          requestHeaders: { cookie: FAKE_COOKIE },
          requestBody: JSON.stringify({
            operationName: 'GetStatus',
            variables: { latitude: -23.54, longitude: -46.59 },
          }),
          responseBody: JSON.stringify({
            data: {
              status: {
                city: { id: 458 },
                coordinate: { latitude: -23.54, longitude: -46.59 },
              },
            },
          }),
        });
      }
      if (href.endsWith('/99')) {
        return jsonResponse({
          id: 99,
          requestHeaders: { cookie: FAKE_COOKIE },
          requestBody: JSON.stringify({
            operationName: 'Products',
            variables: {
              pickup: { latitude: -23.54, longitude: -46.59 },
              payment: {
                paymentProfileUUID: 'pay-uuid-endpoints',
                profileType: 'Personal',
                profileUUID: 'profile-uuid-endpoints',
                uberCashToggleOn: true,
              },
            },
          }),
        });
      }
      throw new Error(`unexpected fetch ${href}`);
    };

    const context = await findRiderContext({
      fetchImpl,
      env: { NL_SERVER_URL: 'https://nl.example', NL_TOKEN: 'token' },
      cache: null,
      readFileImpl: async () => '{}',
    });

    expect(context.payment?.paymentProfileUUID).toBe('pay-uuid-endpoints');
    expect(context.session?.cookie).toBe(FAKE_COOKIE);
    expect(calls.some((url) => url.includes('/api/endpoints?'))).toBe(true);
    expect(
      decodeURIComponent(calls.find((url) => url.includes('/api/endpoints?')) ?? ''),
    ).toContain('hosts=m.uber.com');
    expect(calls.some((url) => url.endsWith('/99'))).toBe(true);
    expect(calls.some((url) => url.endsWith('/50'))).toBe(false);
  });
});

describe('requireRiderSession', () => {
  it('throws the recapture message when NL has no Uber session', async () => {
    const fetchImpl: typeof fetch = async (url) =>
      String(url).includes('/api/requests?')
        ? jsonResponse({ items: [] })
        : jsonResponse({ requestHeaders: {} });

    await expect(
      requireRiderSession({
        fetchImpl,
        env: { NL_SERVER_URL: 'https://nl.example', NL_TOKEN: 'token' },
        cache: null,
        readFileImpl: async () => '{}',
      }),
    ).rejects.toThrow(/Nenhuma sessão da Uber no Network Listener/);
  });
});

describe('findRiderContext session cache', () => {
  const cachedContext: CachedRiderContext = {
    savedAt: 111,
    session: {
      cookie: FAKE_COOKIE,
      userAgent: 'Mozilla/5.0 cache',
      cityId: '458',
    },
    payment: { paymentProfileUUID: 'pay-uuid-cache', profileType: 'Personal' },
    pickup: { latitude: -23.5, longitude: -46.5 },
  };

  function memoryCache(initial: CachedRiderContext | null) {
    const saved: CachedRiderContext[] = [];
    return {
      cache: {
        load: async () => initial,
        save: async (context: CachedRiderContext) => {
          saved.push(context);
        },
      },
      saved,
    };
  }

  it('falls back to the cached session, payment and pickup when NL is empty', async () => {
    const fetchImpl: typeof fetch = async () => jsonResponse({ items: [] });
    const { cache, saved } = memoryCache(cachedContext);

    const context = await findRiderContext({
      fetchImpl,
      env: { NL_SERVER_URL: 'https://nl.example', NL_TOKEN: 'token' },
      readFileImpl: async () => '{}',
      cache,
    });

    expect(context.session?.cookie).toBe(FAKE_COOKIE);
    expect(context.session?.requestId).toBe('cache');
    expect(context.payment?.paymentProfileUUID).toBe('pay-uuid-cache');
    expect(context.pickup).toEqual({ latitude: -23.5, longitude: -46.5 });
    expect(context.cityId).toBe('458');
    expect(saved).toHaveLength(0);
  });

  it('falls back to the cache when the Network Listener request fails', async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new Error('NL offline');
    };
    const { cache } = memoryCache(cachedContext);

    const context = await findRiderContext({
      fetchImpl,
      env: { NL_SERVER_URL: 'https://nl.example', NL_TOKEN: 'token' },
      readFileImpl: async () => '{}',
      cache,
    });

    expect(context.session?.cookie).toBe(FAKE_COOKIE);
    expect(context.payment?.paymentProfileUUID).toBe('pay-uuid-cache');
  });

  it('persists a live session and payment to the cache', async () => {
    const fetchImpl: typeof fetch = async (url) => {
      const href = String(url);
      if (href.includes('/api/requests?')) {
        return jsonResponse({ items: [{ id: 7, startedAt: 400 }] });
      }
      if (href.endsWith('/7')) {
        return jsonResponse({
          id: 7,
          requestHeaders: { cookie: FAKE_COOKIE, 'x-uber-rv-initial-load-city-id': '458' },
          requestBody: JSON.stringify({
            operationName: 'Products',
            variables: {
              pickup: { latitude: -23.54, longitude: -46.59 },
              payment: { paymentProfileUUID: 'pay-live', profileType: 'Personal' },
            },
          }),
        });
      }
      return jsonResponse({ items: [] });
    };
    const { cache, saved } = memoryCache(null);

    await findRiderContext({
      fetchImpl,
      env: { NL_SERVER_URL: 'https://nl.example', NL_TOKEN: 'token' },
      readFileImpl: async () => '{}',
      cache,
    });

    expect(saved).toHaveLength(1);
    expect(saved[0]?.session.cookie).toBe(FAKE_COOKIE);
    expect(saved[0]?.payment?.paymentProfileUUID).toBe('pay-live');
  });
});

describe('readRiderHealth', () => {
  it('reports a cached session and payment with the capture age', async () => {
    const savedAt = Date.now() - 90_000;
    const cache = {
      load: async (): Promise<CachedRiderContext> => ({
        savedAt,
        session: { cookie: FAKE_COOKIE, userAgent: 'Mozilla/5.0 cache', cityId: '458' },
        payment: { paymentProfileUUID: 'pay-uuid-cache', profileType: 'Personal' },
        pickup: { latitude: -23.5, longitude: -46.5 },
      }),
      save: async () => undefined,
    };

    const health = await readRiderHealth({
      fetchImpl: async () => jsonResponse({ items: [] }),
      env: { NL_SERVER_URL: 'https://nl.example', NL_TOKEN: 'token' },
      readFileImpl: async () => '{}',
      cache,
    });

    expect(health).toMatchObject({
      sessao: true,
      pagamento: true,
      origem: 'cache',
      erro: null,
    });
    expect(health.captura_idade_s).toBeGreaterThanOrEqual(89);
    expect(health.captura_idade_s).toBeLessThanOrEqual(91);
  });

  it('returns the listener error instead of throwing', async () => {
    const health = await readRiderHealth({
      fetchImpl: async () => {
        throw new Error('NL offline');
      },
      env: { NL_SERVER_URL: 'https://nl.example', NL_TOKEN: 'token' },
      readFileImpl: async () => '{}',
      cache: null,
    });

    expect(health).toEqual({
      sessao: false,
      pagamento: false,
      captura_idade_s: null,
      origem: null,
      erro: 'NL offline',
    });
  });
});
