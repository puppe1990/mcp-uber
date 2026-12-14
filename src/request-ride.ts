import { postUberGraphql } from './graphql.js';
import { requireRiderSession } from './network-listener.js';
import { resolvePlace, type ResolvedPlace } from './places.js';
import { parseFareTickets, pickFareTicket, type FareTicket } from './products.js';
import {
  GET_PRE_PLUS_ONES_QUERY,
  GET_STATUS_QUERY,
  PRODUCTS_QUERY,
  PUDO_REFINEMENT_QUERY,
  TRIP_REQUEST_MUTATION,
} from './queries.js';
import {
  productsVariables,
  resolveOrigem,
  resolveParadas,
  toQuotePlace,
  type QuoteDeps,
  type QuotePlace,
} from './quote.js';
import { buildTripRequestVariables, requireUberPlace } from './trip-request.js';
import type { UberPayment, UberWebSession } from './web-session.js';

const BUSY_STATUSES = new Set([
  'ArrivingAtPickup',
  'WaitingForPickup',
  'OnTrip',
  'Dispatching',
  'EnRoute',
  'Completing',
  'InProgress',
]);

export interface RequestRideInput {
  destino: string;
  origem?: string;
  paradas?: string[];
  produto?: string;
  confirm: boolean;
  dry_run?: boolean;
}

export interface RequestRideResult {
  uuid: string;
  produto: string;
  preco: string | null;
  origem: QuotePlace;
  destino: QuotePlace;
  paradas: QuotePlace[];
  dry_run?: boolean;
  rendezvous_fallback: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function requirePayment(payment?: UberPayment): UberPayment {
  if (!payment?.paymentProfileUUID) {
    throw new Error(
      'Não achei o pagamento na sessão da Uber. Abre m.uber.com logado com o Network Listener ligado.',
    );
  }
  return payment;
}

async function readStatus(
  session: UberWebSession,
  origem: ResolvedPlace,
  deps: QuoteDeps,
): Promise<{ clientStatus: string; nearbyVehiclesCount: number }> {
  const payload = await postUberGraphql({
    session,
    operationName: 'GetStatus',
    query: GET_STATUS_QUERY,
    variables: { latitude: origem.latitude, longitude: origem.longitude },
    fetchImpl: deps.fetchImpl,
  });
  const status = asRecord(asRecord(asRecord(payload)?.data)?.status);
  const clientStatus = typeof status?.clientStatus === 'string' ? status.clientStatus : 'Looking';
  const nearby = Array.isArray(status?.nearbyVehicles) ? status.nearbyVehicles.length : 0;
  return { clientStatus, nearbyVehiclesCount: nearby };
}

function assertIdle(clientStatus: string): void {
  if (BUSY_STATUSES.has(clientStatus)) {
    throw new Error(`Já tem corrida em andamento (${clientStatus}).`);
  }
}

async function refineRendezvous(
  session: UberWebSession,
  origem: ResolvedPlace,
  ticket: FareTicket,
  deps: QuoteDeps,
): Promise<{ id: string; fallback: boolean }> {
  const payload = await postUberGraphql({
    session,
    operationName: 'PudoLocationRefinement',
    query: PUDO_REFINEMENT_QUERY,
    variables: {
      pickup: { latitude: origem.latitude, longitude: origem.longitude },
      vvid: Number(ticket.id),
      id: origem.id,
      provider: origem.provider,
      source: origem.source ?? 'SEARCH',
    },
    fetchImpl: deps.fetchImpl,
  });
  const locations = asRecord(asRecord(asRecord(payload)?.data)?.pudoLocationRefinement)?.locations;
  const first = Array.isArray(locations) ? asRecord(locations[0]) : null;
  const points = Array.isArray(first?.accessPoints) ? first.accessPoints : [];
  const uuid = asRecord(points[0])?.uuid;
  if (typeof uuid === 'string' && uuid) return { id: uuid, fallback: false };
  if (origem.id) return { id: origem.id, fallback: true };
  throw new Error('Não achei o ponto de embarque (rendezvous) na Uber.');
}

async function firePrePlusOnes(
  session: UberWebSession,
  origem: ResolvedPlace,
  ticket: FareTicket,
  deps: QuoteDeps,
): Promise<void> {
  await postUberGraphql({
    session,
    operationName: 'GetPrePlusOnesData',
    query: GET_PRE_PLUS_ONES_QUERY,
    variables: {
      pickup: { latitude: origem.latitude, longitude: origem.longitude },
      vvid: Number(ticket.id),
      skipVenue: true,
    },
    fetchImpl: deps.fetchImpl,
  });
}

function tripUuid(payload: unknown): string {
  const root = asRecord(payload);
  const trip = asRecord(asRecord(root?.data)?.tripRequest);
  if (trip?.errorCode || trip?.errorKey) {
    throw new Error(`Uber recusou a corrida: ${String(trip.errorKey ?? trip.errorCode)}`);
  }
  if (typeof trip?.uuid !== 'string' || !trip.uuid) {
    throw new Error('Uber não devolveu o uuid da corrida.');
  }
  return trip.uuid;
}

export async function requestRide(
  input: RequestRideInput,
  deps: QuoteDeps = {},
): Promise<RequestRideResult> {
  if (!input.dry_run && input.confirm !== true) {
    throw new Error('Chamar a Uber exige confirm=true (ou dry_run=true para só simular).');
  }
  if (!input.destino?.trim()) {
    throw new Error('Passa o destino da corrida.');
  }
  const context = await (deps.loadContext ?? requireRiderSession)(deps);
  const session = { ...context.session, cityId: context.cityId ?? context.session.cityId };
  const origem = await resolveOrigem(input.origem, context, session, deps);
  const status = await readStatus(session, origem, deps);
  assertIdle(status.clientStatus);
  const destino = await resolvePlace({
    query: input.destino,
    type: 'destination',
    bias: { latitude: origem.latitude, longitude: origem.longitude },
    fetchImpl: deps.fetchImpl,
    cookie: session.cookie,
    userAgent: session.userAgent,
  });
  const paradas = await resolveParadas(input.paradas, origem, session, deps);
  if (!input.dry_run) {
    requireUberPlace(origem);
    requireUberPlace(destino);
    for (const stop of paradas) requireUberPlace(stop);
  }
  const payment = input.dry_run ? context.payment : requirePayment(context.payment);
  const products = await postUberGraphql({
    session,
    operationName: 'Products',
    query: PRODUCTS_QUERY,
    variables: productsVariables(origem, [...paradas, destino], payment),
    fetchImpl: deps.fetchImpl,
  });
  const tickets = parseFareTickets(products);
  const ticket = pickFareTicket(tickets.produtos, tickets.default_vvid, input.produto);
  const rendezvous =
    input.dry_run && !origem.id
      ? { id: '', fallback: true }
      : await refineRendezvous(session, origem, ticket, deps);
  if (input.dry_run) {
    return {
      uuid: '',
      produto: ticket.nome,
      preco: ticket.preco,
      origem: toQuotePlace(origem),
      destino: toQuotePlace(destino),
      paradas: paradas.map(toQuotePlace),
      dry_run: true,
      rendezvous_fallback: rendezvous.fallback,
    };
  }
  await firePrePlusOnes(session, origem, ticket, deps);
  const livePayment = requirePayment(payment);
  const requested = await postUberGraphql({
    session,
    operationName: 'TripRequest',
    query: TRIP_REQUEST_MUTATION,
    variables: buildTripRequestVariables({
      ticket,
      origem,
      destino,
      paradas,
      payment: livePayment,
      nearbyVehiclesCount: status.nearbyVehiclesCount,
      rendezvousId: rendezvous.id,
    }),
    fetchImpl: deps.fetchImpl,
  });
  return {
    uuid: tripUuid(requested),
    produto: ticket.nome,
    preco: ticket.preco,
    origem: toQuotePlace(origem),
    destino: toQuotePlace(destino),
    paradas: paradas.map(toQuotePlace),
    rendezvous_fallback: rendezvous.fallback,
  };
}
