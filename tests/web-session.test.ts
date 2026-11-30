import { describe, expect, it } from 'vitest';
import {
  NO_SESSION_MESSAGE,
  TRUNCATED_COOKIE_MESSAGE,
  buildUberWebHeaders,
  extractCapturedSession,
  extractQuoteHints,
  isTruncatedHeaderValue,
  isUberWebSessionCookie,
} from '../src/web-session.js';

const FAKE_COOKIE = 'sid=session-abc; jwt-session=jwt-abc; isWebLogin=true';

describe('web session', () => {
  it('accepts rider cookies and rejects analytics-only cookies', () => {
    expect(isUberWebSessionCookie(FAKE_COOKIE)).toBe(true);
    expect(isUberWebSessionCookie('sid=abc')).toBe(true);
    expect(isUberWebSessionCookie('jwt-session=abc')).toBe(true);
    expect(isUberWebSessionCookie('isWebLogin=true')).toBe(true);
    expect(isUberWebSessionCookie('_ua=device-only')).toBe(false);
    expect(isUberWebSessionCookie('')).toBe(false);
  });

  it('extracts cookie and user-agent from a captured m.uber.com request', () => {
    expect(extractCapturedSession({ requestHeaders: { cookie: '_ua=only' } })).toBeNull();
    expect(
      extractCapturedSession({
        requestHeaders: {
          cookie: FAKE_COOKIE,
          'user-agent': 'Mozilla/5.0 test',
          'x-uber-rv-initial-load-city-id': '458',
        },
      }),
    ).toEqual({
      cookie: FAKE_COOKIE,
      userAgent: 'Mozilla/5.0 test',
      cityId: '458',
    });
  });

  it('rejects a truncated Network Listener cookie before fetch', () => {
    expect(isTruncatedHeaderValue(`${'x'.repeat(2048)}\u2026`)).toBe(true);
    expect(() => buildUberWebHeaders({ cookie: `${'sid='}${'a'.repeat(2048)}\u2026` })).toThrow(
      TRUNCATED_COOKIE_MESSAGE,
    );
  });

  it('builds GraphQL headers with the captured cookie and web-plan client', () => {
    const headers = buildUberWebHeaders({
      cookie: FAKE_COOKIE,
      userAgent: 'Mozilla/5.0 test',
      cityId: '458',
    });

    expect(headers.Cookie).toBe(FAKE_COOKIE);
    expect(headers['x-csrf-token']).toBe('x');
    expect(headers['x-uber-client-name']).toBe('web-plan');
    expect(headers['x-uber-rv-session-type']).toBe('desktop_session');
    expect(headers['x-uber-rv-initial-load-city-id']).toBe('458');
    expect(headers.Origin).toBe('https://m.uber.com');
    expect(headers.Referer).toBe('https://m.uber.com/go/product-selection');
    expect(headers['User-Agent']).toBe('Mozilla/5.0 test');
  });

  it('pulls payment and pickup hints from a Products body without exposing other fields', () => {
    const hints = extractQuoteHints({
      requestBody: JSON.stringify({
        operationName: 'Products',
        variables: {
          pickup: { latitude: -23.5419961, longitude: -46.5926678 },
          destinations: [{ latitude: -23.63, longitude: -46.78 }],
          payment: {
            paymentProfileUUID: 'pay-uuid-test',
            profileType: 'Personal',
            profileUUID: 'profile-uuid-test',
            uberCashToggleOn: true,
          },
          paymentProfileUUID: 'pay-uuid-test',
          profileType: 'Personal',
          profileUUID: 'profile-uuid-test',
          includeRecommended: false,
          isHcv: false,
        },
      }),
    });

    expect(hints).toEqual({
      operationName: 'Products',
      pickup: { latitude: -23.5419961, longitude: -46.5926678 },
      payment: {
        paymentProfileUUID: 'pay-uuid-test',
        profileType: 'Personal',
        profileUUID: 'profile-uuid-test',
        uberCashToggleOn: true,
      },
    });
  });

  it('pulls last rider coordinate from a GetStatus body', () => {
    expect(
      extractQuoteHints({
        requestBody: JSON.stringify({
          operationName: 'GetStatus',
          variables: { latitude: -23.54, longitude: -46.59 },
        }),
        responseBody: JSON.stringify({
          data: {
            status: {
              city: { id: 458, name: 'sao_paulo' },
              coordinate: { latitude: -23.5419961, longitude: -46.5926678 },
            },
          },
        }),
      }),
    ).toEqual({
      operationName: 'GetStatus',
      pickup: { latitude: -23.5419961, longitude: -46.5926678 },
      cityId: '458',
    });
  });

  it('exports a PT-BR recapture message', () => {
    expect(NO_SESSION_MESSAGE).toMatch(/Network Listener/);
    expect(NO_SESSION_MESSAGE).toMatch(/m\.uber\.com/);
  });
});
