import { postUberGraphql } from './graphql.js';
import {
  requireRiderSession,
  type NetworkListenerDeps,
  type RiderContext,
} from './network-listener.js';
import { resolvePlace, type ResolvedPlace } from './places.js';
import { parseProducts, type CotacaoProdutos } from './products.js';
import { PRODUCTS_QUERY } from './queries.js';
import type { Coordinate, UberPayment, UberWebSession } from './web-session.js';

export interface QuoteInput {
  destino: string;
  origem?: string;
  paradas?: string[];
  pago?: boolean;
}

export interface QuotePlace {
  lat: number;
  lng: number;
  label: string;
}

export interface QuoteResult extends CotacaoProdutos {
  origem: QuotePlace;
  destino: QuotePlace;
  paradas: QuotePlace[];
  com_pagamento: boolean;
}

export interface QuoteDeps extends NetworkListenerDeps {
  loadContext?: () => Promise<RiderContext & { session: NonNullable<RiderContext['session']> }>;
}

export function toQuotePlace(place: ResolvedPlace): QuotePlace {
  return { lat: place.latitude, lng: place.longitude, label: place.label };
}

export function productsVariables(
  pickup: Coordinate,
  destinations: Coordinate[],
  payment?: UberPayment,
) {
  const variables: Record<string, unknown> = {
    destinations: destinations.map((stop) => ({
      latitude: stop.latitude,
      longitude: stop.longitude,
    })),
    pickup: { latitude: pickup.latitude, longitude: pickup.longitude },
    includeRecommended: false,
    isHcv: false,
  };
  if (!payment) return variables;
  variables.payment = payment;
  if (payment.paymentProfileUUID) variables.paymentProfileUUID = payment.paymentProfileUUID;
  if (payment.profileType) variables.profileType = payment.profileType;
  if (payment.profileUUID) variables.profileUUID = payment.profileUUID;
  return variables;
}

export async function resolveOrigem(
  origem: string | undefined,
  context: RiderContext,
  session: UberWebSession,
  deps: QuoteDeps,
): Promise<ResolvedPlace> {
  if (origem) {
    return resolvePlace({
      query: origem,
      type: 'pickup',
      bias: context.pickup,
      fetchImpl: deps.fetchImpl,
      cookie: session.cookie,
      userAgent: session.userAgent,
    });
  }
  if (!context.pickup) {
    throw new Error('Passa a origem da corrida; não achei a última origem na sessão da Uber.');
  }
  return {
    latitude: context.pickup.latitude,
    longitude: context.pickup.longitude,
    label: 'última origem da sessão',
  };
}

export async function resolveParadas(
  paradas: string[] | undefined,
  origem: ResolvedPlace,
  session: UberWebSession,
  deps: QuoteDeps,
): Promise<ResolvedPlace[]> {
  const queries = (paradas ?? []).map((query) => query.trim()).filter(Boolean);
  const places: ResolvedPlace[] = [];
  for (const query of queries) {
    places.push(
      await resolvePlace({
        query,
        type: 'destination',
        bias: { latitude: origem.latitude, longitude: origem.longitude },
        fetchImpl: deps.fetchImpl,
        cookie: session.cookie,
        userAgent: session.userAgent,
      }),
    );
  }
  return places;
}

export async function quoteRide(input: QuoteInput, deps: QuoteDeps = {}): Promise<QuoteResult> {
  if (!input.destino?.trim()) {
    throw new Error('Passa o destino da corrida.');
  }
  const context = await (deps.loadContext ?? requireRiderSession)(deps);
  const session = { ...context.session, cityId: context.cityId ?? context.session.cityId };
  const origem = await resolveOrigem(input.origem, context, session, deps);
  const destino = await resolvePlace({
    query: input.destino,
    type: 'destination',
    bias: { latitude: origem.latitude, longitude: origem.longitude },
    fetchImpl: deps.fetchImpl,
    cookie: session.cookie,
    userAgent: session.userAgent,
  });
  const paradas = await resolveParadas(input.paradas, origem, session, deps);
  const payment = input.pago === false ? undefined : context.payment;
  const payload = await postUberGraphql({
    session,
    operationName: 'Products',
    query: PRODUCTS_QUERY,
    variables: productsVariables(origem, [...paradas, destino], payment),
    fetchImpl: deps.fetchImpl,
  });
  const parsed = parseProducts(payload);
  return {
    origem: toQuotePlace(origem),
    destino: toQuotePlace(destino),
    paradas: paradas.map(toQuotePlace),
    com_pagamento: Boolean(payment?.paymentProfileUUID),
    ...parsed,
  };
}
