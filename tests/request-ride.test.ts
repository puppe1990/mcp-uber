import { describe, expect, it } from 'vitest';
import { requestRide } from '../src/request-ride.js';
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
  pickup: { latitude: -23.53968, longitude: -46.5836905 },
  payment: {
    paymentProfileUUID: 'pay-uuid-test',
    profileType: 'Personal',
    profileUUID: 'profile-uuid-test',
    uberCashToggleOn: true,
  },
  cityId: '458',
};

const fareMeta = JSON.stringify({
  cityID: '458',
  countryIso2: 'BR',
  fareUUID: 'fare-uuid',
  vehicleViewID: 3825,
  productUuid: 'prod-uuid',
  upfrontFare: { fare: '21.93', vehicleViewId: 3825 },
});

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
              is3p: false,
              cityID: '458',
              productUuid: 'prod-uuid',
              parentProductUuid: 'parent-uuid',
              productClassificationTypeName: 'UBERX',
              estimatedTripTime: 900,
              etaInMin: 4,
              fares: [
                {
                  fare: 'R$21.93',
                  fareAmountE5: 2193000,
                  capacity: 4,
                  hasPromo: false,
                  meta: fareMeta,
                },
              ],
            },
          ],
        },
      ],
    },
  },
};

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function graphqlRouter(handlers: {
  GetStatus?: Record<string, unknown>;
  Products?: Record<string, unknown>;
  PudoLocationRefinement?: Record<string, unknown>;
  GetPrePlusOnesData?: Record<string, unknown>;
  TripRequest?: Record<string, unknown>;
  onTripRequest?: (body: Record<string, unknown>) => void;
  places?: boolean;
}): typeof fetch {
  return async (url, init) => {
    const href = String(url);
    if (handlers.places && href.includes('/api/pudoLocationSearch')) {
      const query = String(JSON.parse(String(init?.body ?? '{}')).query);
      const xereta = /xereta/i.test(query);
      return json({
        status: 'success',
        data: [
          {
            id: xereta ? 'place-xereta' : 'place-herval',
            provider: xereta ? 'google_places' : 'uber_places',
            addressLine1: xereta ? 'Xereta' : 'Herval',
          },
        ],
      });
    }
    if (handlers.places && href.includes('/api/loadTSPlaceDetails')) {
      const body = JSON.parse(String(init?.body ?? '{}'));
      const xereta = body.id === 'place-xereta';
      return json({
        status: 'success',
        data: {
          id: body.id,
          provider: body.provider,
          lat: xereta ? -23.5400785 : -23.53968,
          long: xereta ? -46.5908713 : -46.5836905,
          addressLine1: xereta ? 'Xereta' : 'Herval',
          addressLine2: 'São Paulo - SP',
          fullAddress: xereta ? 'Xereta' : 'Herval',
        },
      });
    }
    if (href !== 'https://m.uber.com/go/graphql') {
      throw new Error(`unexpected fetch ${url}`);
    }
    const body = JSON.parse(String(init?.body ?? '{}'));
    const op = body.operationName as string;
    if (op === 'TripRequest') handlers.onTripRequest?.(body);
    const payload =
      handlers[
        op as
          'GetStatus' | 'Products' | 'PudoLocationRefinement' | 'GetPrePlusOnesData' | 'TripRequest'
      ];
    if (!payload) throw new Error(`unexpected operation ${op}`);
    return json(payload);
  };
}

const idleStatus = {
  data: { status: { clientStatus: 'Looking', nearbyVehicles: [{ id: 'v1' }] } },
};
const refinement = {
  data: {
    pudoLocationRefinement: {
      locations: [{ accessPoints: [{ uuid: 'rendez-uuid', provider: 'uber_places' }] }],
    },
  },
};

describe('requestRide', () => {
  it('refuses to request without confirm true', async () => {
    await expect(
      requestRide(
        { destino: '-23.54,-46.59', confirm: false },
        { fetchImpl: graphqlRouter({}), loadContext: async () => riderContext },
      ),
    ).rejects.toThrow(/confirm=true/);
  });

  it('refuses when a trip is already underway', async () => {
    await expect(
      requestRide(
        { origem: '-23.54,-46.59', destino: '-23.54,-46.59', confirm: true },
        {
          fetchImpl: graphqlRouter({
            GetStatus: { data: { status: { clientStatus: 'ArrivingAtPickup' } } },
          }),
          loadContext: async () => riderContext,
        },
      ),
    ).rejects.toThrow(/Já tem corrida em andamento/);
  });

  it('asks for an address when the place has no Uber id', async () => {
    await expect(
      requestRide(
        { origem: '-23.54,-46.59', destino: '-23.63,-46.78', confirm: true },
        {
          fetchImpl: graphqlRouter({ GetStatus: idleStatus, Products: productsEnvelope }),
          loadContext: async () => riderContext,
        },
      ),
    ).rejects.toThrow(/sem id da Uber/);
  });

  it('posts TripRequest and omits cookie and payment from the result', async () => {
    let sent: Record<string, unknown> | undefined;
    const result = await requestRide(
      {
        origem: 'Rua Herval, 1211',
        destino: 'Rua Herval, 1211',
        paradas: ['Jardim Escola Xereta'],
        produto: 'UberX',
        confirm: true,
      },
      {
        fetchImpl: graphqlRouter({
          places: true,
          GetStatus: idleStatus,
          Products: productsEnvelope,
          PudoLocationRefinement: refinement,
          GetPrePlusOnesData: { data: { ftux: null } },
          TripRequest: { data: { tripRequest: { uuid: 'trip-uuid', errorCode: null } } },
          onTripRequest: (body) => {
            sent = body;
          },
        }),
        loadContext: async () => riderContext,
      },
    );

    expect(sent?.operationName).toBe('TripRequest');
    expect(result).toMatchObject({
      uuid: 'trip-uuid',
      produto: 'UberX',
      preco: 'R$21.93',
      rendezvous_fallback: false,
    });
    expect(JSON.stringify(result)).not.toContain(FAKE_COOKIE);
    expect(JSON.stringify(result)).not.toContain('pay-uuid-test');
    expect(JSON.stringify(result)).not.toContain('fare-uuid');
  });

  it('maps a 401 from GraphQL to the recapture message', async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response('unauthorized', { status: 401, statusText: 'Unauthorized' });

    await expect(
      requestRide(
        { origem: '-23.54,-46.59', destino: '-23.54,-46.59', confirm: true },
        { fetchImpl, loadContext: async () => riderContext },
      ),
    ).rejects.toThrow(SESSION_EXPIRED_MESSAGE);
  });

  it('previews the chosen fare without posting TripRequest', async () => {
    let tripCalled = false;
    const result = await requestRide(
      {
        origem: 'Rua Herval, 1211',
        destino: 'Rua Herval, 1211',
        paradas: ['Jardim Escola Xereta'],
        produto: 'UberX',
        confirm: false,
        dry_run: true,
      },
      {
        fetchImpl: graphqlRouter({
          places: true,
          GetStatus: idleStatus,
          Products: productsEnvelope,
          PudoLocationRefinement: refinement,
          onTripRequest: () => {
            tripCalled = true;
          },
        }),
        loadContext: async () => riderContext,
      },
    );

    expect(result).toMatchObject({
      dry_run: true,
      produto: 'UberX',
      preco: 'R$21.93',
      uuid: '',
      rendezvous_fallback: false,
    });
    expect(tripCalled).toBe(false);
  });

  it('flags a rendezvous fallback when Uber returns no access points', async () => {
    let sent: Record<string, unknown> | undefined;
    const result = await requestRide(
      { origem: 'Rua Herval, 1211', destino: 'Rua Herval, 1211', produto: 'UberX', confirm: true },
      {
        fetchImpl: graphqlRouter({
          places: true,
          GetStatus: idleStatus,
          Products: productsEnvelope,
          PudoLocationRefinement: { data: { pudoLocationRefinement: { locations: [] } } },
          GetPrePlusOnesData: { data: { ftux: null } },
          TripRequest: { data: { tripRequest: { uuid: 'trip-uuid' } } },
          onTripRequest: (body) => {
            sent = body;
          },
        }),
        loadContext: async () => riderContext,
      },
    );

    expect(result.rendezvous_fallback).toBe(true);
    const variables = sent?.variables as {
      origin?: { rendezvous?: { id?: string } };
    };
    expect(variables.origin?.rendezvous?.id).toBe('place-herval');
  });
});
