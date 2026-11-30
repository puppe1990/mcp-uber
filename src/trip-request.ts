import { randomUUID } from 'node:crypto';
import type { ResolvedPlace } from './places.js';
import type { FareTicket } from './products.js';
import type { UberPayment } from './web-session.js';

export const WEB_PLAN_CHECKOUT_USE_CASE = 'yhmvvwxovgzqionxwhprhrznpkikhrjvszqvkhlh';

export interface TripRequestInput {
  ticket: FareTicket;
  origem: ResolvedPlace;
  destino: ResolvedPlace;
  paradas: ResolvedPlace[];
  payment: UberPayment;
  nearbyVehiclesCount: number;
  rendezvousId: string;
}

export function requireUberPlace(
  place: ResolvedPlace,
): asserts place is ResolvedPlace & { id: string } {
  if (!place.id) {
    throw new Error(
      `Passa o endereço, não só lat,lng. O ponto "${place.label}" veio sem id da Uber.`,
    );
  }
}

function inputLocation(place: ResolvedPlace): Record<string, unknown> {
  return {
    addressLine1: place.addressLine1 ?? place.label,
    addressLine2: place.addressLine2 ?? '',
    coordinate: { latitude: place.latitude, longitude: place.longitude },
    id: place.id,
    provider: place.provider ?? 'uber_places',
    source: place.source ?? 'SEARCH',
  };
}

function parseFareMeta(ticket: FareTicket): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(ticket.fare_meta);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    /* handled below */
  }
  throw new Error('Tarifa da Uber veio sem ticket (fare.meta).');
}

function mergeFareMeta(ticket: FareTicket, nearbyVehiclesCount: number): string {
  return JSON.stringify({
    ...parseFareMeta(ticket),
    nearbyVehiclesCount,
    productClassificationTypeName: ticket.classification,
  });
}

function checkoutActionResult(ticket: FareTicket, payment: UberPayment): string {
  return JSON.stringify({
    checkoutSessionUUID: randomUUID(),
    useCaseKey: WEB_PLAN_CHECKOUT_USE_CASE,
    actionResults: [],
    estimatedPaymentPlan: {
      defaultPaymentProfile: {
        currencyAmount: {
          amountE5: ticket.preco_e5 ?? 0,
          currencyCode: 'BRL',
        },
        paymentProfileUUID: payment.paymentProfileUUID,
      },
      useCredits: payment.uberCashToggleOn !== false,
    },
  });
}

export function buildTripRequestVariables(input: TripRequestInput): Record<string, unknown> {
  const location = inputLocation(input.origem);
  const displayName = input.payment.profileType ?? 'Personal';
  return {
    capacity: input.ticket.capacidade ?? 4,
    destinations: [...input.paradas, input.destino].map(inputLocation),
    guest: null,
    locationSource: 'SEARCH',
    meta: mergeFareMeta(input.ticket, input.nearbyVehiclesCount),
    origin: {
      location,
      rendezvous: {
        ...location,
        id: input.rendezvousId,
        nickname: location.addressLine1,
      },
      rendezvousDetail: {
        shouldGeneratePickupDispatchPin: false,
        zoneID: '',
      },
    },
    payment: {
      choseToCashDefer: false,
      expenseInfoCode: null,
      expenseInfoMemo: null,
      extraPaymentData: null,
      paymentMethodDisplayName: displayName,
      paymentProfileUUID: input.payment.paymentProfileUUID,
      policyUUID: null,
      profileTokenType: displayName,
      profileType: input.payment.profileType,
      profileUUID: input.payment.profileUUID,
      useCredits: input.payment.uberCashToggleOn !== false,
      checkoutActionResult: checkoutActionResult(input.ticket, input.payment),
    },
    tippingSpec: { amount: { amountE5: 0, currencyCode: 'USD' } },
    type: 'ON_DEMAND',
    vehicleView: {
      description: input.ticket.nome,
      id: Number(input.ticket.id),
      is3p: input.ticket.is3p,
    },
    waypointSpecs: [],
  };
}
