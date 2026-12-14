import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const DEFAULT_PLACE_CACHE_PATH = join(homedir(), '.config', 'mcp-uber', 'places.json');
export const PLACE_CACHE_VERSION = 1;

export interface CachedPlace {
  latitude: number;
  longitude: number;
  label: string;
  id: string;
  provider: string;
  source?: string;
  addressLine1?: string;
  addressLine2?: string;
}

export interface PlaceCache {
  get(query: string): Promise<CachedPlace | null>;
}

export interface FilePlaceCacheDeps {
  path?: string;
  readFileImpl?: (path: string, encoding: 'utf8') => Promise<string>;
  writeFileImpl?: (path: string, data: string, options: { mode: number }) => Promise<void>;
  mkdirImpl?: (path: string, options: { recursive: boolean }) => Promise<string | undefined>;
  chmodImpl?: (path: string, mode: number) => Promise<void>;
}

interface PlaceCacheFile {
  version: number;
  places: Record<string, CachedPlace>;
}

export function foldPlaceQuery(text: string): string {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

function parsePlace(value: unknown): CachedPlace | null {
  const record = asRecord(value);
  if (!record) return null;
  if (typeof record.latitude !== 'number' || typeof record.longitude !== 'number') return null;
  if (typeof record.id !== 'string' || !record.id) return null;
  if (typeof record.provider !== 'string' || !record.provider) return null;
  const label = stringOrUndefined(record.label) ?? stringOrUndefined(record.addressLine1);
  if (!label) return null;
  return {
    latitude: record.latitude,
    longitude: record.longitude,
    label,
    id: record.id,
    provider: record.provider,
    source: stringOrUndefined(record.source),
    addressLine1: stringOrUndefined(record.addressLine1),
    addressLine2: stringOrUndefined(record.addressLine2),
  };
}

export function parsePlaceCache(raw: string): Map<string, CachedPlace> {
  const places = new Map<string, CachedPlace>();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return places;
  }
  const entries = asRecord(asRecord(parsed)?.places);
  if (!entries) return places;
  for (const [key, value] of Object.entries(entries)) {
    const place = parsePlace(value);
    if (place) places.set(foldPlaceQuery(key), place);
  }
  return places;
}

async function readCacheFile(path: string, readFileImpl: FilePlaceCacheDeps['readFileImpl']) {
  try {
    return await (readFileImpl ?? readFile)(path, 'utf8');
  } catch {
    return '';
  }
}

async function writeCacheFile(
  path: string,
  file: PlaceCacheFile,
  deps: FilePlaceCacheDeps,
): Promise<void> {
  await (deps.mkdirImpl ?? mkdir)(dirname(path), { recursive: true });
  await (deps.writeFileImpl ?? writeFile)(path, JSON.stringify(file, null, 2), { mode: 0o600 });
  await (deps.chmodImpl ?? chmod)(path, 0o600).catch(() => undefined);
}

export function createFilePlaceCache(deps: FilePlaceCacheDeps = {}): PlaceCache {
  const path = deps.path ?? DEFAULT_PLACE_CACHE_PATH;
  return {
    async get(query: string) {
      const raw = await readCacheFile(path, deps.readFileImpl);
      return raw ? (parsePlaceCache(raw).get(foldPlaceQuery(query)) ?? null) : null;
    },
  };
}

export async function putPlaceInCache(
  query: string,
  place: CachedPlace,
  deps: FilePlaceCacheDeps = {},
): Promise<void> {
  const path = deps.path ?? DEFAULT_PLACE_CACHE_PATH;
  const raw = await readCacheFile(path, deps.readFileImpl);
  const places = raw ? parsePlaceCache(raw) : new Map<string, CachedPlace>();
  places.set(foldPlaceQuery(query), place);
  await writeCacheFile(
    path,
    { version: PLACE_CACHE_VERSION, places: Object.fromEntries(places) },
    deps,
  );
}

export async function removePlaceFromCache(
  query: string,
  deps: FilePlaceCacheDeps = {},
): Promise<boolean> {
  const path = deps.path ?? DEFAULT_PLACE_CACHE_PATH;
  const raw = await readCacheFile(path, deps.readFileImpl);
  const places = raw ? parsePlaceCache(raw) : new Map<string, CachedPlace>();
  const removed = places.delete(foldPlaceQuery(query));
  if (!removed) return false;
  await writeCacheFile(
    path,
    { version: PLACE_CACHE_VERSION, places: Object.fromEntries(places) },
    deps,
  );
  return true;
}
