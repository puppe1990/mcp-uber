import { describe, expect, it } from 'vitest';
import { parseFareTickets, pickFareTicket } from '../src/products.js';
import { buildTripRequestVariables } from '../src/trip-request.js';
import type { ResolvedPlace } from '../src/places.js';

const fareMeta = {
  cityID: '458',
  countryIso2: 'BR',
  etd: { estimatedTripTime: 900 },
  fareEstimateInfo: {},
  fareFlowUUID: 'flow-uuid',
  fareRequestUUID: 'req-uuid',
  fareSessionUUID: 'sess-uuid',
  fareUUID: 'fare-uuid',
  originalArgs: {},
  parentProductTypeUUID: 'parent-uuid',
  pricingParams: {},
  productUuid: 'prod-uuid',
  upfrontFare: { fare: '21.93', vehicleViewId: 3825 },
  vehicleViewID: 3825,
};

const envelope = {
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
                  meta: JSON.stringify(fareMeta),
                },
              ],
            },
          ],
        },
      ],
    },
  },
};

const origem: ResolvedPlace = {
  latitude: -23.53968,
  longitude: -46.5836905,
  label: 'Rua Herval, 1211',
  id: 'place-herval',
  provider: 'uber_places',
  source: 'SEARCH',
  addressLine1: 'Rua Herval, 1211 - Belém',
  addressLine2: 'Sao Paulo - SP, 03062-000',
};

const parada: ResolvedPlace = {
  latitude: -23.5400785,
  longitude: -46.5908713,
  label: 'Jardim Escola Xereta',
  id: 'place-xereta',
  provider: 'google_places',
  source: 'SEARCH',
  addressLine1: 'Jardim Escola Xereta',
  addressLine2: 'R. Júlio de Castilhos, 1067, São Paulo - SP',
};

describe('parseFareTickets', () => {
  it('keeps the fare meta ticket off the public quote shape', () => {
    const parsed = parseFareTickets(envelope);
    expect(parsed.produtos[0]).toMatchObject({
      id: '3825',
      nome: 'UberX',
      preco: 'R$21.93',
      classification: 'UBERX',
    });
    expect(parsed.produtos[0].fare_meta).toContain('fareUUID');
    expect(JSON.stringify(parsed.produtos[0])).toContain('fare_meta');
  });
});

describe('pickFareTicket', () => {
  it('picks UberX by name and falls back to default vvid', () => {
    const { produtos, default_vvid } = parseFareTickets(envelope);
    expect(pickFareTicket(produtos, default_vvid, 'uberx').id).toBe('3825');
    expect(pickFareTicket(produtos, default_vvid).id).toBe('3825');
  });
});

describe('buildTripRequestVariables', () => {
  it('puts extra stops before the final destination and keeps the fare ticket', () => {
    const ticket = pickFareTicket(parseFareTickets(envelope).produtos, '3825', 'UberX');
    const variables = buildTripRequestVariables({
      ticket,
      origem,
      destino: origem,
      paradas: [parada],
      payment: {
        paymentProfileUUID: 'pay-uuid-test',
        profileType: 'Personal',
        profileUUID: 'profile-uuid-test',
        uberCashToggleOn: true,
      },
      nearbyVehiclesCount: 19,
      rendezvousId: 'rendez-uuid',
    });

    expect(variables.type).toBe('ON_DEMAND');
    expect(variables.capacity).toBe(4);
    expect(variables.vehicleView).toEqual({ description: 'UberX', id: 3825, is3p: false });
    expect(variables.destinations).toEqual([
      expect.objectContaining({ id: 'place-xereta', source: 'SEARCH' }),
      expect.objectContaining({ id: 'place-herval' }),
    ]);
    expect(variables.origin).toMatchObject({
      location: { id: 'place-herval' },
      rendezvous: { id: 'rendez-uuid' },
      rendezvousDetail: { shouldGeneratePickupDispatchPin: false, zoneID: '' },
    });
    expect(variables.waypointSpecs).toEqual([]);
    const meta = JSON.parse(String(variables.meta));
    expect(meta.vehicleViewID).toBe(3825);
    expect(meta.productClassificationTypeName).toBe('UBERX');
    expect(meta.nearbyVehiclesCount).toBe(19);
    expect(meta.fareUUID).toBe('fare-uuid');
    expect(JSON.stringify(variables)).not.toContain('sid=');
  });
});
