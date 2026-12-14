import { describe, expect, it } from 'vitest';
import { quoteRide } from '../src/quote.js';
import type { RiderContext } from '../src/network-listener.js';
import { SESSION_EXPIRED_MESSAGE } from '../src/web-session.js';

const FAKE_COOKIE = 'sid=session-abc; jwt-session=jwt-abc';

const riderContext: RiderContext & { session: NonNullable<RiderContext['session']> } = {
  session: {
    cookie: FAKE_COOKIE,
    userAgent: 'Mozilla/5.0 test',
    cityId: '458',
    requestId: 11,
    capturedAt: 200,
  },
  pickup: { latitude: -23.5419961, longitude: -46.5926678 },
  payment: {
    paymentProfileUUID: 'pay-uuid-test',
    profileType: 'Personal',
    profileUUID: 'profile-uuid-test',
    uberCashToggleOn: true,
  },
  cityId: '458',
};

const productsEnvelope = {
  data: {
    products: {
      defaultVVID: 3825,
      tiers: [
        {
          title: 'Economy',
          products: [
            {
              id: 3825,
              displayName: 'UberX',
              isAvailable: true,
              estimatedTripTime: 3706,
              etaInMin: 4,
              fares: [{ fare: 'R$71.93', fareAmountE5: 7193000, capacity: 4, hasPromo: false }],
            },
          ],
        },
      ],
    },
  },
};

function graphqlFetch(onBody?: (body: Record<string, unknown>) => void): typeof fetch {
  return async (url, init) => {
    if (String(url) !== 'https://m.uber.com/go/graphql') {
      throw new Error(`unexpected fetch ${url}`);
    }
    const body = JSON.parse(String(init?.body ?? '{}'));
    onBody?.(body);
    const headers = init?.headers as Record<string, string>;
    expect(headers.Cookie).toBe(FAKE_COOKIE);
    expect(headers['x-uber-client-name']).toBe('web-plan');
    return new Response(JSON.stringify(productsEnvelope), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
}

describe('quoteRide', () => {
  it('quotes products for coordinates and omits payment and cookie from the result', async () => {
    let sent: Record<string, unknown> | undefined;
    const result = await quoteRide(
      { origem: '-23.5419961,-46.5926678', destino: '-23.6345526,-46.788669' },
      { fetchImpl: graphqlFetch((body) => (sent = body)), loadContext: async () => riderContext },
    );

    expect(sent?.operationName).toBe('Products');
    expect(sent?.variables).toMatchObject({
      pickup: { latitude: -23.5419961, longitude: -46.5926678 },
      destinations: [{ latitude: -23.6345526, longitude: -46.788669 }],
      payment: { paymentProfileUUID: 'pay-uuid-test', profileType: 'Personal' },
    });
    expect(JSON.stringify(result)).not.toContain('pay-uuid-test');
    expect(JSON.stringify(result)).not.toContain(FAKE_COOKIE);
    expect(result.produtos[0]).toMatchObject({
      nome: 'UberX',
      preco: 'R$71.93',
      preco_reais: 71.93,
    });
    expect(result.origem).toEqual({
      lat: -23.5419961,
      lng: -46.5926678,
      label: '-23.5419961,-46.5926678',
    });
    expect(result.destino.lat).toBe(-23.6345526);
    expect(result.default_vvid).toBe('3825');
    expect(result.com_pagamento).toBe(true);
  });

  it('uses the last captured pickup when origem is omitted', async () => {
    let sent: Record<string, unknown> | undefined;
    const result = await quoteRide(
      { destino: '-23.6345526,-46.788669' },
      { fetchImpl: graphqlFetch((body) => (sent = body)), loadContext: async () => riderContext },
    );

    expect(sent?.variables).toMatchObject({
      pickup: { latitude: -23.5419961, longitude: -46.5926678 },
    });
    expect(result.origem).toEqual({
      lat: -23.5419961,
      lng: -46.5926678,
      label: 'última origem da sessão',
    });
  });

  it('maps a 401 from GraphQL to the recapture message', async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response('unauthorized', { status: 401, statusText: 'Unauthorized' });

    await expect(
      quoteRide(
        { origem: '-23.54,-46.59', destino: '-23.63,-46.78' },
        { fetchImpl, loadContext: async () => riderContext },
      ),
    ).rejects.toThrow(SESSION_EXPIRED_MESSAGE);
  });

  it('asks for origem when the session has no last pickup', async () => {
    await expect(
      quoteRide(
        { destino: '-23.63,-46.78' },
        {
          fetchImpl: graphqlFetch(),
          loadContext: async () => ({ ...riderContext, pickup: undefined }),
        },
      ),
    ).rejects.toThrow(/Passa a origem da corrida/);
  });

  it('puts extra stops before the final destination in destinations', async () => {
    let sent: Record<string, unknown> | undefined;
    const result = await quoteRide(
      {
        origem: '-23.53968,-46.5836905',
        destino: '-23.53968,-46.5836905',
        paradas: ['-23.5400785,-46.5908713'],
      },
      { fetchImpl: graphqlFetch((body) => (sent = body)), loadContext: async () => riderContext },
    );

    expect(sent?.variables).toMatchObject({
      pickup: { latitude: -23.53968, longitude: -46.5836905 },
      destinations: [
        { latitude: -23.5400785, longitude: -46.5908713 },
        { latitude: -23.53968, longitude: -46.5836905 },
      ],
    });
    expect(result.paradas).toEqual([
      { lat: -23.5400785, lng: -46.5908713, label: '-23.5400785,-46.5908713' },
    ]);
    expect(result.destino).toEqual({
      lat: -23.53968,
      lng: -46.5836905,
      label: '-23.53968,-46.5836905',
    });
  });

  it('omits payment when pago is false, even with a captured profile', async () => {
    let sent: Record<string, unknown> | undefined;
    const result = await quoteRide(
      { origem: '-23.5419961,-46.5926678', destino: '-23.6345526,-46.788669', pago: false },
      { fetchImpl: graphqlFetch((body) => (sent = body)), loadContext: async () => riderContext },
    );

    const variables = sent?.variables as Record<string, unknown>;
    expect(variables.payment).toBeUndefined();
    expect(result.com_pagamento).toBe(false);
  });

  it('marks com_pagamento false when the session has no payment profile', async () => {
    const result = await quoteRide(
      { origem: '-23.54,-46.59', destino: '-23.63,-46.78' },
      {
        fetchImpl: graphqlFetch(),
        loadContext: async () => ({ ...riderContext, payment: undefined }),
      },
    );

    expect(result.com_pagamento).toBe(false);
  });
});
