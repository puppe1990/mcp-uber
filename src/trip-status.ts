import { postUberGraphql } from './graphql.js';
import { requireRiderSession } from './network-listener.js';
import { GET_STATUS_QUERY } from './queries.js';
import { resolveOrigem, type QuoteDeps } from './quote.js';

export type TripFase = 'livre' | 'despachando' | 'a_caminho' | 'no_embarque' | 'em_viagem';

export interface TripStatus {
  status: string;
  fase: TripFase;
  aceitou: boolean;
  chegou: boolean;
  em_viagem: boolean;
  eta_min: number | null;
  eta_texto: string | null;
  eta_destino_s: number | null;
  titulo: string | null;
  preco: string | null;
  poll_ms: number | null;
}

export interface TripStatusInput {
  origem?: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function faseOf(clientStatus: string, aceitou: boolean): TripFase {
  if (clientStatus === 'Dispatching') return 'despachando';
  if (clientStatus === 'WaitingForPickup') return 'a_caminho';
  if (clientStatus === 'ArrivingAtPickup') return 'no_embarque';
  if (clientStatus === 'OnTrip' || clientStatus === 'Completing' || clientStatus === 'InProgress') {
    return 'em_viagem';
  }
  if (aceitou) return 'a_caminho';
  return 'livre';
}

export function parseTripStatus(payload: unknown): TripStatus {
  const root = asRecord(payload);
  const status = asRecord(asRecord(root?.data)?.status);
  if (!status) {
    throw new Error('Resposta de status da Uber vazia.');
  }
  const clientStatus = typeof status.clientStatus === 'string' ? status.clientStatus : 'Looking';
  const trip = asRecord(status.trip);
  const driver = asRecord(trip?.driver);
  const message = asRecord(trip?.statusMessage);
  const driverStatus = stringOrNull(driver?.status);
  const chegou = clientStatus === 'ArrivingAtPickup' || driverStatus === 'Arrived';
  const em_viagem =
    clientStatus === 'OnTrip' ||
    clientStatus === 'Completing' ||
    clientStatus === 'InProgress' ||
    driverStatus === 'DrivingClient';
  const aceitou =
    chegou || em_viagem || driverStatus === 'Accepted' || clientStatus === 'WaitingForPickup';
  const eta_min = aceitou && !em_viagem ? numberOrNull(trip?.eta) : null;
  return {
    status: clientStatus,
    fase: faseOf(clientStatus, aceitou),
    aceitou,
    chegou,
    em_viagem,
    eta_min,
    eta_texto: aceitou && !em_viagem ? stringOrNull(trip?.etaStringShort) : null,
    eta_destino_s: numberOrNull(trip?.etaToDestination),
    titulo: stringOrNull(message?.title),
    preco: stringOrNull(trip?.fareString),
    poll_ms: numberOrNull(status.pollingIntervalMs),
  };
}

export async function readTripStatus(
  input: TripStatusInput = {},
  deps: QuoteDeps = {},
): Promise<TripStatus> {
  const context = await (deps.loadContext ?? requireRiderSession)(deps);
  const session = { ...context.session, cityId: context.cityId ?? context.session.cityId };
  const origem = await resolveOrigem(input.origem, context, session, deps);
  const payload = await postUberGraphql({
    session,
    operationName: 'GetStatus',
    query: GET_STATUS_QUERY,
    variables: { latitude: origem.latitude, longitude: origem.longitude },
    fetchImpl: deps.fetchImpl,
  });
  return parseTripStatus(payload);
}
