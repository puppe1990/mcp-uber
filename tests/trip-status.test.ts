import { describe, expect, it } from 'vitest';
import { GET_STATUS_QUERY } from '../src/queries.js';
import { parseTripStatus, readTripStatus } from '../src/trip-status.js';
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
  cityId: '458',
};

function envelope(status: Record<string, unknown>) {
  return { data: { status } };
}

const looking = envelope({
  clientStatus: 'Looking',
  pollingIntervalMs: 4000,
  nearbyVehicles: [{ id: 'v1', etaInMin: 4, etaStringShort: '4 mins' }],
  trip: null,
});

const dispatching = envelope({
  clientStatus: 'Dispatching',
  pollingIntervalMs: 4000,
  nearbyVehicles: [],
  trip: {
    clientStatus: 'Dispatching',
    eta: 0,
    etaStringShort: '',
    etaToDestination: 0,
    fareString: 'R$21.93',
    driver: null,
    statusMessage: {
      detailMode: 'MinutesToPickup',
      title: 'Meet at Rua Herval, 1211 - Belém',
      subtitle: '',
    },
  },
});

const waiting = envelope({
  clientStatus: 'WaitingForPickup',
  pollingIntervalMs: 4000,
  nearbyVehicles: [],
  trip: {
    clientStatus: 'WaitingForPickup',
    eta: 3,
    etaStringShort: '3 mins',
    etaToDestination: 724,
    fareString: 'R$21.93',
    driver: {
      status: 'Accepted',
      name: 'SECRET_DRIVER',
      uuid: 'driver-uuid',
      pictureUrl: 'https://example.invalid/p.jpg',
    },
    vehicle: { licensePlate: 'SECRET-PLATE', make: 'Hyundai' },
    statusMessage: {
      detailMode: 'MinutesToPickup',
      title: 'Meet at Rua Herval, 1211 - Belém',
      subtitle: '',
    },
  },
});

const arriving = envelope({
  clientStatus: 'ArrivingAtPickup',
  pollingIntervalMs: 4000,
  trip: {
    clientStatus: 'ArrivingAtPickup',
    eta: 0,
    etaStringShort: '0 mins',
    etaToDestination: 505,
    fareString: 'R$21.93',
    driver: { status: 'Arrived' },
    statusMessage: {
      detailMode: 'MinutesToPickup',
      title: 'Meet at Rua Herval, 1211 - Belém',
      subtitle: '',
    },
  },
});

const onTrip = envelope({
  clientStatus: 'OnTrip',
  pollingIntervalMs: 4000,
  trip: {
    clientStatus: 'OnTrip',
    eta: 0,
    etaStringShort: '0 mins',
    etaToDestination: 4,
    fareString: 'R$21.93',
    driver: { status: 'DrivingClient' },
    statusMessage: {
      detailMode: 'TimeOfDropoff',
      title: 'Heading to Xereta',
      subtitle: '',
    },
  },
});

describe('parseTripStatus', () => {
  it('treats Looking without a trip as idle', () => {
    expect(parseTripStatus(looking)).toMatchObject({
      status: 'Looking',
      fase: 'livre',
      aceitou: false,
      chegou: false,
      em_viagem: false,
      eta_min: null,
    });
  });

  it('treats Dispatching as searching before a driver accepts', () => {
    expect(parseTripStatus(dispatching)).toMatchObject({
      status: 'Dispatching',
      fase: 'despachando',
      aceitou: false,
      chegou: false,
      eta_min: null,
      preco: 'R$21.93',
    });
  });

  it('marks accept and minutes-to-pickup on WaitingForPickup', () => {
    const parsed = parseTripStatus(waiting);
    expect(parsed).toMatchObject({
      status: 'WaitingForPickup',
      fase: 'a_caminho',
      aceitou: true,
      chegou: false,
      em_viagem: false,
      eta_min: 3,
      eta_texto: '3 mins',
      eta_destino_s: 724,
      titulo: 'Meet at Rua Herval, 1211 - Belém',
    });
    expect(JSON.stringify(parsed)).not.toContain('SECRET_DRIVER');
    expect(JSON.stringify(parsed)).not.toContain('SECRET-PLATE');
    expect(JSON.stringify(parsed)).not.toContain('driver-uuid');
  });

  it('marks arrived when ArrivingAtPickup', () => {
    expect(parseTripStatus(arriving)).toMatchObject({
      status: 'ArrivingAtPickup',
      fase: 'no_embarque',
      aceitou: true,
      chegou: true,
      eta_min: 0,
      eta_texto: '0 mins',
    });
  });

  it('uses etaToDestination seconds while OnTrip', () => {
    expect(parseTripStatus(onTrip)).toMatchObject({
      status: 'OnTrip',
      fase: 'em_viagem',
      aceitou: true,
      em_viagem: true,
      eta_min: null,
      eta_destino_s: 4,
    });
  });
});

describe('readTripStatus', () => {
  it('posts GetStatus and omits the session cookie', async () => {
    let sent: Record<string, unknown> | undefined;
    const result = await readTripStatus(
      {},
      {
        loadContext: async () => riderContext,
        fetchImpl: async (url, init) => {
          expect(String(url)).toBe('https://m.uber.com/go/graphql');
          sent = JSON.parse(String(init?.body ?? '{}'));
          return new Response(JSON.stringify(waiting), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        },
      },
    );
    expect(sent?.operationName).toBe('GetStatus');
    expect(sent?.variables).toEqual({
      latitude: -23.53968,
      longitude: -46.5836905,
    });
    expect(result.aceitou).toBe(true);
    expect(result.eta_min).toBe(3);
    expect(JSON.stringify(result)).not.toContain(FAKE_COOKIE);
  });

  it('maps a 401 from GraphQL to the recapture message', async () => {
    await expect(
      readTripStatus(
        {},
        {
          loadContext: async () => riderContext,
          fetchImpl: async () =>
            new Response('unauthorized', { status: 401, statusText: 'Unauthorized' }),
        },
      ),
    ).rejects.toThrow(SESSION_EXPIRED_MESSAGE);
  });

  it('declares GetStatus coordinates as non-null Float', () => {
    expect(GET_STATUS_QUERY).toContain('$latitude: Float!');
    expect(GET_STATUS_QUERY).toContain('$longitude: Float!');
  });
});
