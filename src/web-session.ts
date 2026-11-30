export const M_UBER_ORIGIN = 'https://m.uber.com';
export const PRODUCTS_REFERER = `${M_UBER_ORIGIN}/go/product-selection`;
export const GRAPHQL_URL = `${M_UBER_ORIGIN}/go/graphql`;
export const DEFAULT_CITY_ID = '458';
export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const TRUNCATED_COOKIE_MESSAGE =
  'Cookie da sessão da Uber veio truncado no Network Listener (limite de 2048). Recarrega a extensão atualizada e abre m.uber.com logado.';
export const SESSION_EXPIRED_MESSAGE =
  'Sessão da Uber expirou. Abre m.uber.com logado com o Network Listener ligado.';
export const NO_SESSION_MESSAGE =
  'Nenhuma sessão da Uber no Network Listener. Abre m.uber.com logado com o Network Listener ligado.';

const SESSION_COOKIE_NAMES = new Set(['sid', 'jwt-session', 'isweblogin']);

export interface UberWebSession {
  cookie: string;
  userAgent: string | null;
  cityId: string | null;
}

export interface Coordinate {
  latitude: number;
  longitude: number;
}

export interface UberPayment {
  paymentProfileUUID?: string;
  profileType?: string;
  profileUUID?: string;
  uberCashToggleOn?: boolean;
}

export interface QuoteHints {
  operationName?: string;
  pickup?: Coordinate;
  payment?: UberPayment;
  cityId?: string;
}

export function headerValue(
  headers: Record<string, string> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const needle = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === needle) return value;
  }
  return undefined;
}

function cookieNames(cookieHeader: string): string[] {
  return String(cookieHeader)
    .split(';')
    .map((pair) => pair.split('=')[0]?.trim().toLowerCase())
    .filter((name): name is string => Boolean(name));
}

export function isUberWebSessionCookie(cookieHeader: unknown): boolean {
  if (!cookieHeader) return false;
  return cookieNames(String(cookieHeader)).some((name) => SESSION_COOKIE_NAMES.has(name));
}

export function isTruncatedHeaderValue(value: unknown): boolean {
  const text = String(value ?? '');
  if (!text) return false;
  if (text.includes('\u2026') || text.includes('[truncado]')) return true;
  for (const char of text) {
    if (char.charCodeAt(0) > 255) return true;
  }
  return false;
}

export function extractCapturedSession(
  record: { requestHeaders?: Record<string, string> } | null | undefined,
): UberWebSession | null {
  const cookie = headerValue(record?.requestHeaders, 'cookie');
  if (!cookie || !isUberWebSessionCookie(cookie)) return null;
  return {
    cookie,
    userAgent: headerValue(record?.requestHeaders, 'user-agent') ?? null,
    cityId: headerValue(record?.requestHeaders, 'x-uber-rv-initial-load-city-id') ?? null,
  };
}

export function buildUberWebHeaders(session: {
  cookie: string;
  userAgent?: string | null;
  cityId?: string | null;
}): Record<string, string> {
  if (isTruncatedHeaderValue(session.cookie)) {
    throw new Error(TRUNCATED_COOKIE_MESSAGE);
  }
  return {
    Cookie: session.cookie,
    Accept: '*/*',
    'Content-Type': 'application/json',
    Origin: M_UBER_ORIGIN,
    Referer: PRODUCTS_REFERER,
    'User-Agent': session.userAgent || DEFAULT_USER_AGENT,
    'Accept-Language': 'pt-BR,pt;q=0.9',
    'x-csrf-token': 'x',
    'x-uber-client-name': 'web-plan',
    'x-uber-rv-session-type': 'desktop_session',
    'x-uber-rv-initial-load-city-id': session.cityId || DEFAULT_CITY_ID,
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseBody(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string') {
    try {
      return asRecord(JSON.parse(value));
    } catch {
      return null;
    }
  }
  return asRecord(value);
}

function coordinate(value: unknown): Coordinate | undefined {
  const rec = asRecord(value);
  if (typeof rec?.latitude !== 'number' || typeof rec?.longitude !== 'number') return undefined;
  return { latitude: rec.latitude, longitude: rec.longitude };
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

function paymentFromVariables(variables: Record<string, unknown>): UberPayment | undefined {
  const nested = asRecord(variables.payment);
  const payment: UberPayment = {};
  const profileUuid =
    stringField(nested?.paymentProfileUUID) ?? stringField(variables.paymentProfileUUID);
  const profileType = stringField(nested?.profileType) ?? stringField(variables.profileType);
  const riderUuid = stringField(nested?.profileUUID) ?? stringField(variables.profileUUID);
  if (profileUuid) payment.paymentProfileUUID = profileUuid;
  if (profileType) payment.profileType = profileType;
  if (riderUuid) payment.profileUUID = riderUuid;
  if (typeof nested?.uberCashToggleOn === 'boolean')
    payment.uberCashToggleOn = nested.uberCashToggleOn;
  return Object.keys(payment).length ? payment : undefined;
}

function productsHints(request: Record<string, unknown>): QuoteHints {
  const variables = asRecord(request.variables) ?? {};
  const hints: QuoteHints = { operationName: 'Products' };
  const pickup = coordinate(variables.pickup);
  const payment = paymentFromVariables(variables);
  if (pickup) hints.pickup = pickup;
  if (payment) hints.payment = payment;
  return hints;
}

function statusHints(
  request: Record<string, unknown>,
  response: Record<string, unknown> | null,
): QuoteHints {
  const status = asRecord(asRecord(asRecord(response?.data)?.status));
  const hints: QuoteHints = { operationName: 'GetStatus' };
  const pickup = coordinate(status?.coordinate) ?? coordinate(asRecord(request.variables));
  const cityId = asRecord(status?.city)?.id;
  if (pickup) hints.pickup = pickup;
  if (cityId != null) hints.cityId = String(cityId);
  return hints;
}

export function extractQuoteHints(record: {
  requestBody?: unknown;
  responseBody?: unknown;
}): QuoteHints | null {
  const request = parseBody(record.requestBody);
  if (!request) return null;
  if (request.operationName === 'Products') return productsHints(request);
  if (request.operationName === 'GetStatus')
    return statusHints(request, parseBody(record.responseBody));
  return typeof request.operationName === 'string'
    ? { operationName: request.operationName }
    : null;
}
