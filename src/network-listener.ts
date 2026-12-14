import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fetchWithTimeout } from './http.js';
import {
  createFileSessionCache,
  DEFAULT_SESSION_CACHE_PATH,
  DEFAULT_SESSION_CACHE_TTL_MS,
  type CachedRiderContext,
  type SessionCache,
} from './session-cache.js';
import {
  extractCapturedSession,
  extractQuoteHints,
  NO_SESSION_MESSAGE,
  type Coordinate,
  type UberPayment,
  type UberWebSession,
} from './web-session.js';

export const DEFAULT_CONFIG_PATH = join(homedir(), '.config', 'network-listener', 'config.json');
export const UBER_HOST = 'm.uber.com';
export const DEFAULT_LIST_LIMIT = 40;
export const DEFAULT_MAX_LOOKUPS = 25;
export const DEFAULT_PRODUCT_LOOKUPS = 8;

export interface NetworkListenerConfig {
  serverUrl: string;
  token: string;
}

export interface NetworkListenerDeps {
  fetchImpl?: typeof fetch;
  configPath?: string;
  env?: NodeJS.ProcessEnv;
  readFileImpl?: (path: string, encoding: 'utf8') => Promise<string>;
  listLimit?: number;
  maxLookups?: number;
  cache?: SessionCache | null;
  cachePath?: string;
  cacheTtlMs?: number;
}

export interface CapturedUberSession extends UberWebSession {
  requestId: number | string;
  capturedAt: number | null;
}

export interface RiderContext {
  session: CapturedUberSession | null;
  pickup?: Coordinate;
  payment?: UberPayment;
  cityId?: string;
}

function normalizeBaseUrl(value: string): string {
  return value.replace(/\/+$/, '');
}

export async function readNetworkListenerConfig({
  configPath = DEFAULT_CONFIG_PATH,
  env = process.env,
  readFileImpl = readFile,
}: Pick<
  NetworkListenerDeps,
  'configPath' | 'env' | 'readFileImpl'
> = {}): Promise<NetworkListenerConfig> {
  let fileConfig: { serverUrl?: string; token?: string } = {};
  try {
    fileConfig = JSON.parse(await readFileImpl(configPath, 'utf8'));
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code !== 'ENOENT') {
      throw new Error(
        `Could not read the Network Listener config at ${configPath}: ${err.message}`,
        {
          cause: error,
        },
      );
    }
  }
  const serverUrl = env.NL_SERVER_URL || fileConfig.serverUrl;
  const token = env.NL_TOKEN || fileConfig.token;
  if (!serverUrl || !token) {
    throw new Error(
      `Network Listener is not configured; expected ${configPath} with serverUrl and token (or NL_SERVER_URL and NL_TOKEN)`,
    );
  }
  return { serverUrl: normalizeBaseUrl(serverUrl), token };
}

async function getJson(
  config: NetworkListenerConfig,
  path: string,
  fetchImpl: typeof fetch,
): Promise<unknown> {
  const response = await fetchWithTimeout(fetchImpl, `${config.serverUrl}${path}`, {
    headers: { Authorization: `Bearer ${config.token}`, Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(
      `Network Listener request ${path} failed: ${response.status} ${response.statusText}`,
    );
  }
  return response.json();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function requestItems(list: unknown): Record<string, unknown>[] {
  const items = asRecord(list)?.items;
  return Array.isArray(items)
    ? items.filter((item): item is Record<string, unknown> => Boolean(asRecord(item)))
    : [];
}

function startedAt(item: Record<string, unknown>): number {
  return typeof item.startedAt === 'number' ? item.startedAt : 0;
}

function withCaptureMeta(
  session: UberWebSession,
  item: Record<string, unknown>,
): CapturedUberSession {
  return {
    ...session,
    requestId: item.id as number | string,
    capturedAt: item.startedAt == null ? null : startedAt(item),
  };
}

async function listUberRecords(deps: NetworkListenerDeps): Promise<{
  config: NetworkListenerConfig;
  fetchImpl: typeof fetch;
  items: Record<string, unknown>[];
  maxLookups: number;
}> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const config = await readNetworkListenerConfig(deps);
  const listLimit = deps.listLimit ?? DEFAULT_LIST_LIMIT;
  const query = new URLSearchParams({ hosts: UBER_HOST, limit: String(listLimit) });
  const list = await getJson(config, `/api/requests?${query}`, fetchImpl);
  const items = requestItems(list).sort((left, right) => startedAt(right) - startedAt(left));
  return { config, fetchImpl, items, maxLookups: deps.maxLookups ?? DEFAULT_MAX_LOOKUPS };
}

export async function findCapturedSession(
  deps: NetworkListenerDeps = {},
): Promise<CapturedUberSession | null> {
  const { config, fetchImpl, items, maxLookups } = await listUberRecords(deps);
  for (const item of items.slice(0, maxLookups)) {
    const record = asRecord(await getJson(config, `/api/requests/${item.id}`, fetchImpl));
    const session = extractCapturedSession({
      requestHeaders: (record?.requestHeaders as Record<string, string> | undefined) ?? {},
    });
    if (session) return withCaptureMeta(session, item);
  }
  return null;
}

function bodyField(record: Record<string, unknown>, key: 'requestBody' | 'responseBody'): unknown {
  if (record[key] != null) return record[key];
  const nested = asRecord(record[key === 'requestBody' ? 'request' : 'response']);
  return nested?.body;
}

function itemPath(item: Record<string, unknown>): string {
  if (typeof item.path === 'string') return item.path;
  if (typeof item.url === 'string') return item.url;
  return '';
}

function shouldInspectRecord(item: Record<string, unknown>): boolean {
  const path = itemPath(item);
  if (!path) return true;
  return path.includes('graphql');
}

function endpointRows(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) {
    return payload.filter((row): row is Record<string, unknown> => Boolean(asRecord(row)));
  }
  return requestItems(payload);
}

function newestProductCaptureIds(payload: unknown): Array<number | string> {
  const products = endpointRows(payload).find((row) => row.operationName === 'Products');
  const ids = Array.isArray(products?.requestIds) ? products.requestIds : [];
  return [...ids].reverse();
}

function paymentHintsFromRecord(record: Record<string, unknown> | null): {
  payment?: UberPayment;
  pickup?: Coordinate;
} {
  const hints = extractQuoteHints({
    requestBody: bodyField(record ?? {}, 'requestBody'),
    responseBody: bodyField(record ?? {}, 'responseBody'),
  });
  if (hints?.operationName !== 'Products' || !hints.payment?.paymentProfileUUID) return {};
  return { payment: hints.payment, pickup: hints.pickup };
}

async function paymentFromProductEndpoints(
  config: NetworkListenerConfig,
  fetchImpl: typeof fetch,
): Promise<{ payment?: UberPayment; pickup?: Coordinate }> {
  const query = new URLSearchParams({ hosts: UBER_HOST });
  const payload = await getJson(config, `/api/endpoints?${query}`, fetchImpl);
  for (const id of newestProductCaptureIds(payload).slice(0, DEFAULT_PRODUCT_LOOKUPS)) {
    const record = asRecord(await getJson(config, `/api/requests/${id}`, fetchImpl));
    const hints = paymentHintsFromRecord(record);
    if (hints.payment) return hints;
  }
  return {};
}

export async function scanRiderContext(deps: NetworkListenerDeps = {}): Promise<RiderContext> {
  const { config, fetchImpl, items, maxLookups } = await listUberRecords(deps);
  const context: RiderContext = { session: null };
  let productsPickup: Coordinate | undefined;
  let statusPickup: Coordinate | undefined;

  for (const item of items.slice(0, maxLookups)) {
    if (!shouldInspectRecord(item)) continue;
    const record = asRecord(await getJson(config, `/api/requests/${item.id}`, fetchImpl));
    if (!record) continue;
    if (!context.session) {
      const session = extractCapturedSession({
        requestHeaders: (record.requestHeaders as Record<string, string> | undefined) ?? {},
      });
      if (session) context.session = withCaptureMeta(session, item);
    }
    const hints = extractQuoteHints({
      requestBody: bodyField(record, 'requestBody'),
      responseBody: bodyField(record, 'responseBody'),
    });
    if (hints?.operationName === 'Products' && !context.payment) {
      context.payment = hints.payment;
      productsPickup = hints.pickup;
    }
    if (hints?.operationName === 'GetStatus' && !statusPickup) {
      statusPickup = hints.pickup;
      if (hints.cityId) context.cityId = hints.cityId;
    }
    if (context.session && (context.payment || productsPickup) && statusPickup) break;
  }

  if (!context.payment) {
    const fromProducts = await paymentFromProductEndpoints(config, fetchImpl);
    context.payment = fromProducts.payment;
    productsPickup = productsPickup ?? fromProducts.pickup;
  }

  context.pickup = statusPickup ?? productsPickup;
  if (!context.cityId && context.session?.cityId) context.cityId = context.session.cityId;
  return context;
}

function resolveSessionCache(deps: NetworkListenerDeps): SessionCache | null {
  if (deps.cache === null) return null;
  if (deps.cache) return deps.cache;
  if (deps.env?.UBER_SESSION_CACHE === 'off') return null;
  const path = deps.cachePath ?? deps.env?.UBER_SESSION_CACHE_PATH ?? DEFAULT_SESSION_CACHE_PATH;
  const rawTtl = Number(deps.env?.UBER_SESSION_CACHE_TTL_MS);
  const ttlMs =
    deps.cacheTtlMs ??
    (Number.isFinite(rawTtl) && rawTtl > 0 ? rawTtl : DEFAULT_SESSION_CACHE_TTL_MS);
  return createFileSessionCache({ path, ttlMs });
}

function mergeCachedContext(context: RiderContext, cached: CachedRiderContext | null): void {
  if (cached?.session && !context.session) {
    context.session = { ...cached.session, requestId: 'cache', capturedAt: cached.savedAt };
  }
  if (cached?.payment && !context.payment) context.payment = cached.payment;
  if (cached?.pickup && !context.pickup) context.pickup = cached.pickup;
  if (!context.cityId && context.session?.cityId) context.cityId = context.session.cityId;
}

async function persistRiderContext(
  cache: SessionCache,
  context: RiderContext,
  liveSession: boolean,
  livePayment: boolean,
  cached: CachedRiderContext | null,
): Promise<void> {
  if (!context.session || (!liveSession && !livePayment)) return;
  await cache
    .save({
      savedAt: liveSession ? Date.now() : (cached?.savedAt ?? Date.now()),
      session: {
        cookie: context.session.cookie,
        userAgent: context.session.userAgent,
        cityId: context.session.cityId,
      },
      payment: context.payment,
      pickup: context.pickup,
    })
    .catch(() => undefined);
}

export async function findRiderContext(deps: NetworkListenerDeps = {}): Promise<RiderContext> {
  const cache = resolveSessionCache(deps);
  const cached = cache ? await cache.load() : null;
  let context: RiderContext;
  try {
    context = await scanRiderContext(deps);
  } catch (error) {
    if (!cached) throw error;
    context = { session: null };
  }
  const liveSession = Boolean(context.session);
  const livePayment = Boolean(context.payment);
  mergeCachedContext(context, cached);
  if (cache) await persistRiderContext(cache, context, liveSession, livePayment, cached);
  return context;
}

export interface RiderHealth {
  sessao: boolean;
  pagamento: boolean;
  captura_idade_s: number | null;
  origem: 'network_listener' | 'cache' | null;
  erro: string | null;
}

export async function readRiderHealth(deps: NetworkListenerDeps = {}): Promise<RiderHealth> {
  try {
    const context = await findRiderContext(deps);
    const capturedAt = context.session?.capturedAt ?? null;
    return {
      sessao: Boolean(context.session),
      pagamento: Boolean(context.payment?.paymentProfileUUID),
      captura_idade_s:
        capturedAt == null ? null : Math.max(0, Math.round((Date.now() - capturedAt) / 1000)),
      origem: context.session
        ? context.session.requestId === 'cache'
          ? 'cache'
          : 'network_listener'
        : null,
      erro: null,
    };
  } catch (error) {
    return {
      sessao: false,
      pagamento: false,
      captura_idade_s: null,
      origem: null,
      erro: error instanceof Error ? error.message : 'erro desconhecido',
    };
  }
}

export async function requireRiderSession(
  deps: NetworkListenerDeps = {},
): Promise<RiderContext & { session: CapturedUberSession }> {
  const context = await findRiderContext(deps);
  if (!context.session) {
    throw new Error(NO_SESSION_MESSAGE);
  }
  return context as RiderContext & { session: CapturedUberSession };
}
