import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createFilePlaceCache,
  foldPlaceQuery,
  parsePlaceCache,
  putPlaceInCache,
  removePlaceFromCache,
  type CachedPlace,
} from '../src/place-cache.js';
import { buildPlace, parsePlaceArgs } from '../src/place-save-args.js';

const place: CachedPlace = {
  latitude: -23.53968,
  longitude: -46.5836874,
  label: 'Rua Herval, 1211 - Belém',
  id: '89c05a98-8d7e-a330-bd30-0207c7c0d007',
  provider: 'uber_places',
  source: 'SEARCH',
  addressLine1: 'Rua Herval, 1211 - Belém',
  addressLine2: 'Sao Paulo - SP, 03062-000',
};

describe('foldPlaceQuery', () => {
  it('folds accents, case and spacing', () => {
    expect(foldPlaceQuery('  Rua Júlio  de Castilhos ')).toBe('rua julio de castilhos');
  });
});

describe('parsePlaceCache', () => {
  it('keeps valid places and drops malformed entries', () => {
    const raw = JSON.stringify({
      version: 1,
      places: { 'Rua Herval, 1211': place, bad: { latitude: 1 } },
    });

    const cache = parsePlaceCache(raw);

    expect(cache.get('rua herval, 1211')).toEqual(place);
    expect(cache.size).toBe(1);
  });

  it('returns an empty map for corrupt JSON', () => {
    expect(parsePlaceCache('not json').size).toBe(0);
  });
});

describe('file place cache', () => {
  it('puts, gets and removes a place', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mcp-uber-places-'));
    const path = join(dir, 'places.json');

    await putPlaceInCache('Rua Herval, 1211', place, { path });
    const cache = createFilePlaceCache({ path });
    await expect(cache.get('rua herval, 1211')).resolves.toEqual(place);
    expect((await stat(path)).mode & 0o777).toBe(0o600);

    await expect(removePlaceFromCache('rua herval, 1211', { path })).resolves.toBe(true);
    await expect(cache.get('Rua Herval, 1211')).resolves.toBeNull();
    await rm(dir, { recursive: true, force: true });
  });
});

describe('place save args', () => {
  it('parses the place fields and converts coordinates', () => {
    const input = parsePlaceArgs([
      '--query',
      'Rua Herval, 1211',
      '--id',
      '89c05a98',
      '--provider',
      'uber_places',
      '--lat',
      '-23.53968',
      '--lng',
      '-46.5836874',
      '--label',
      'Rua Herval, 1211 - Belém',
    ]);

    expect(buildPlace(input)).toEqual({
      latitude: -23.53968,
      longitude: -46.5836874,
      label: 'Rua Herval, 1211 - Belém',
      id: '89c05a98',
      provider: 'uber_places',
      source: 'SEARCH',
    });
  });

  it('requires query and the place identifiers', () => {
    expect(() => parsePlaceArgs(['--id', 'x'])).toThrow(/Falta --query/);
    expect(() => buildPlace({ remove: false, query: 'x', id: 'x' })).toThrow(/Falta --provider/);
  });
});
