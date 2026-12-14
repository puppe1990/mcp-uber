import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  isUberWebSessionCookie,
  type Coordinate,
  type UberPayment,
  type UberWebSession,
} from './web-session.js';

export const DEFAULT_SESSION_CACHE_PATH = join(homedir(), '.config', 'mcp-uber', 'session.json');
export const DEFAULT_SESSION_CACHE_TTL_MS = 30 * 60 * 1000;

export interface CachedRiderContext {
  savedAt: number;
  session: UberWebSession;
  payment?: UberPayment;
  pickup?: Coordinate;
}

export interface SessionCache {
  load(): Promise<CachedRiderContext | null>;
  save(context: CachedRiderContext): Promise<void>;
}

export interface FileSessionCacheDeps {
  path?: string;
  ttlMs?: number;
  now?: () => number;
  readFileImpl?: (path: string, encoding: 'utf8') => Promise<string>;
  writeFileImpl?: (path: string, data: string, options: { mode: number }) => Promise<void>;
  mkdirImpl?: (path: string, options: { recursive: boolean }) => Promise<string | undefined>;
  chmodImpl?: (path: string, mode: number) => Promise<void>;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function coordinate(value: unknown): Coordinate | undefined {
  const record = asRecord(value);
  if (typeof record?.latitude !== 'number' || typeof record?.longitude !== 'number') {
    return undefined;
  }
  return { latitude: record.latitude, longitude: record.longitude };
}

function parseSession(value: unknown): UberWebSession | undefined {
  const record = asRecord(value);
  const cookie = typeof record?.cookie === 'string' ? record.cookie : '';
  if (!cookie || !isUberWebSessionCookie(cookie)) return undefined;
  return {
    cookie,
    userAgent: typeof record?.userAgent === 'string' ? record.userAgent : null,
    cityId: typeof record?.cityId === 'string' ? record.cityId : null,
  };
}

function parsePayment(value: unknown): UberPayment | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const payment: UberPayment = {};
  if (typeof record.paymentProfileUUID === 'string')
    payment.paymentProfileUUID = record.paymentProfileUUID;
  if (typeof record.profileType === 'string') payment.profileType = record.profileType;
  if (typeof record.profileUUID === 'string') payment.profileUUID = record.profileUUID;
  if (typeof record.uberCashToggleOn === 'boolean')
    payment.uberCashToggleOn = record.uberCashToggleOn;
  return Object.keys(payment).length ? payment : undefined;
}

export function parseCachedContext(
  raw: string,
  nowMs: number,
  ttlMs: number,
): CachedRiderContext | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const record = asRecord(parsed);
  const savedAt = typeof record?.savedAt === 'number' ? record.savedAt : 0;
  if (!savedAt || nowMs - savedAt > ttlMs) return null;
  const session = parseSession(record?.session);
  if (!session) return null;
  return {
    savedAt,
    session,
    payment: parsePayment(record?.payment),
    pickup: coordinate(record?.pickup),
  };
}

export function createFileSessionCache(deps: FileSessionCacheDeps = {}): SessionCache {
  const path = deps.path ?? DEFAULT_SESSION_CACHE_PATH;
  const ttlMs = deps.ttlMs ?? DEFAULT_SESSION_CACHE_TTL_MS;
  const now = deps.now ?? Date.now;
  const readFileImpl = deps.readFileImpl ?? readFile;
  const writeFileImpl = deps.writeFileImpl ?? writeFile;
  const mkdirImpl = deps.mkdirImpl ?? mkdir;
  const chmodImpl = deps.chmodImpl ?? chmod;

  return {
    async load() {
      try {
        const raw = await readFileImpl(path, 'utf8');
        return parseCachedContext(raw, now(), ttlMs);
      } catch {
        return null;
      }
    },
    async save(context: CachedRiderContext) {
      await mkdirImpl(dirname(path), { recursive: true });
      await writeFileImpl(path, JSON.stringify(context), { mode: 0o600 });
      await chmodImpl(path, 0o600).catch(() => undefined);
    },
  };
}
