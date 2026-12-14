import { fetchWithTimeout } from './http.js';
import { createFilePlaceCache, DEFAULT_PLACE_CACHE_PATH, type PlaceCache } from './place-cache.js';
import type { Coordinate } from './web-session.js';
import { DEFAULT_USER_AGENT } from './web-session.js';

export const WWW_UBER_ORIGIN = 'https://www.uber.com';
export const PUDO_SEARCH_URL = `${WWW_UBER_ORIGIN}/api/pudoLocationSearch`;
export const PLACE_DETAILS_URL = `${WWW_UBER_ORIGIN}/api/loadTSPlaceDetails`;
export const SAO_PAULO_CENTER: Coordinate = { latitude: -23.5505, longitude: -46.6333 };

const LAT_LNG = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/;

export type PlaceKind = 'pickup' | 'destination';

export interface PlaceHit {
  id: string;
  provider: string;
  addressLine1?: string;
  addressLine2?: string;
  confidence?: string;
  categories?: string[];
}

export interface ResolvedPlace {
  latitude: number;
  longitude: number;
  label: string;
  id?: string;
  provider?: string;
  source?: string;
  addressLine1?: string;
  addressLine2?: string;
}

export interface PlaceDeps {
  query: string;
  type: PlaceKind;
  bias?: Coordinate;
  fetchImpl?: typeof fetch;
  cookie?: string;
  userAgent?: string | null;
  placeCache?: PlaceCache | null;
  placesPath?: string;
  env?: NodeJS.ProcessEnv;
}

export function parseLatLng(text: string): Coordinate | null {
  const match = String(text ?? '').match(LAT_LNG);
  if (!match) return null;
  return { latitude: Number(match[1]), longitude: Number(match[2]) };
}

function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

function scorePlace(hit: PlaceHit, needle: string): number {
  const line1 = fold(hit.addressLine1 ?? '');
  const line2 = fold(hit.addressLine2 ?? '');
  let score = 0;
  if (line1 === needle) score += 100;
  else if (line1.startsWith(needle) || needle.startsWith(line1)) score += 50;
  else if (line1.includes(needle) || line2.includes(needle)) score += 20;
  if (hit.confidence === 'HIGH') score += 20;
  const categories = (hit.categories ?? []).map((item) => item.toLowerCase());
  if (categories.includes('geography') || categories.includes('landmark')) score += 10;
  if (hit.provider === 'google_places' && categories.includes('geography')) score += 10;
  return score;
}

export function pickPlace(hits: PlaceHit[], query: string): PlaceHit | null {
  if (hits.length === 0) return null;
  const needle = fold(query);
  return hits.reduce((best, hit) =>
    scorePlace(hit, needle) > scorePlace(best, needle) ? hit : best,
  );
}

function wwwHeaders(deps: PlaceDeps): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Origin: WWW_UBER_ORIGIN,
    Referer: `${WWW_UBER_ORIGIN}/`,
    'User-Agent': deps.userAgent || DEFAULT_USER_AGENT,
    'Accept-Language': 'pt-BR,pt;q=0.9',
    'x-csrf-token': 'x',
  };
  return headers;
}

async function postJson(url: string, body: unknown, deps: PlaceDeps): Promise<unknown> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const response = await fetchWithTimeout(fetchImpl, url, {
    method: 'POST',
    headers: wwwHeaders(deps),
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(
      `Uber places ${url} falhou: ${response.status} ${response.statusText}${errorDetail(detail)}`,
    );
  }
  return response.json();
}

function errorDetail(raw: string): string {
  if (!raw) return '';
  try {
    const data = (JSON.parse(raw) as { data?: { message?: string; code?: string } }).data;
    const message = data?.message ?? data?.code;
    return message ? ` (${String(message)})` : '';
  } catch {
    return '';
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function searchHits(payload: unknown): PlaceHit[] {
  const data = asRecord(payload)?.data;
  if (!Array.isArray(data)) return [];
  return data.flatMap((item) => {
    const rec = asRecord(item);
    if (!rec || typeof rec.id !== 'string' || typeof rec.provider !== 'string') return [];
    return [
      {
        id: rec.id,
        provider: rec.provider,
        addressLine1: typeof rec.addressLine1 === 'string' ? rec.addressLine1 : undefined,
        addressLine2: typeof rec.addressLine2 === 'string' ? rec.addressLine2 : undefined,
        confidence: typeof rec.confidence === 'string' ? rec.confidence : undefined,
        categories: Array.isArray(rec.categories)
          ? rec.categories.filter((entry): entry is string => typeof entry === 'string')
          : undefined,
      },
    ];
  });
}

async function searchPlaces(deps: PlaceDeps & { bias: Coordinate }): Promise<PlaceHit[]> {
  const payload = await postJson(
    PUDO_SEARCH_URL,
    {
      latitude: deps.bias.latitude,
      longitude: deps.bias.longitude,
      query: deps.query,
      type: deps.type === 'pickup' ? 'PICKUP' : 'DROPOFF',
    },
    deps,
  );
  return searchHits(payload);
}

async function loadPlaceDetails(deps: PlaceDeps, place: PlaceHit): Promise<ResolvedPlace> {
  const payload = asRecord(
    await postJson(
      PLACE_DETAILS_URL,
      { id: place.id, locale: 'pt-BR', provider: place.provider, type: deps.type },
      deps,
    ),
  );
  const data = asRecord(payload?.data);
  const latitude = data?.lat;
  const longitude = data?.long;
  if (!data || typeof latitude !== 'number' || typeof longitude !== 'number') {
    throw new Error(`Não achei coordenadas para "${deps.query}" na Uber.`);
  }
  const label =
    (typeof data.fullAddress === 'string' && data.fullAddress) ||
    (typeof data.title === 'string' && data.title) ||
    place.addressLine1 ||
    deps.query;
  const id = typeof data.id === 'string' && data.id ? data.id : place.id;
  const provider =
    typeof data.provider === 'string' && data.provider ? data.provider : place.provider;
  return {
    latitude,
    longitude,
    label,
    id,
    provider,
    source: 'SEARCH',
    addressLine1:
      (typeof data.addressLine1 === 'string' && data.addressLine1) || place.addressLine1,
    addressLine2:
      (typeof data.addressLine2 === 'string' && data.addressLine2) || place.addressLine2,
  };
}

function resolvePlaceCache(deps: PlaceDeps): PlaceCache | null {
  if (deps.placeCache === null) return null;
  if (deps.placeCache) return deps.placeCache;
  if (deps.env?.UBER_PLACES_CACHE === 'off') return null;
  const path = deps.placesPath ?? deps.env?.UBER_PLACES_PATH ?? DEFAULT_PLACE_CACHE_PATH;
  return createFilePlaceCache({ path });
}

function placeDetailsHint(query: string, deps: PlaceDeps): string {
  const path = deps.placesPath ?? deps.env?.UBER_PLACES_PATH ?? DEFAULT_PLACE_CACHE_PATH;
  return (
    `Salve o lugar no cache (${path}): node scripts/place-save.mjs ` +
    `--query "${query}" --id <id> --provider <provider> --lat <lat> --lng <lng>`
  );
}

export async function resolvePlace(deps: PlaceDeps): Promise<ResolvedPlace> {
  const coords = parseLatLng(deps.query);
  if (coords) {
    return { latitude: coords.latitude, longitude: coords.longitude, label: deps.query.trim() };
  }
  const cache = resolvePlaceCache(deps);
  const cached = cache ? await cache.get(deps.query) : null;
  if (cached) return { ...cached };
  const bias = deps.bias ?? SAO_PAULO_CENTER;
  const picked = pickPlace(await searchPlaces({ ...deps, bias }), deps.query);
  if (!picked) {
    throw new Error(`Não achei o endereço "${deps.query}" na Uber.`);
  }
  try {
    return await loadPlaceDetails(deps, picked);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.includes('Missing RPC handler') || message.includes('loadTSPlaceDetails')) {
      throw new Error(`${message}. ${placeDetailsHint(deps.query, deps)}`, { cause: error });
    }
    throw error;
  }
}
