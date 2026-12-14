import { describe, expect, it } from 'vitest';
import { parseLatLng, pickPlace, resolvePlace } from '../src/places.js';

const searchHits = [
  {
    addressLine1: 'Porto Seguro Olarias',
    addressLine2: 'Est. Das Olarias, 985 - Jardim Triângulo',
    confidence: 'HIGH',
    id: 'accbf938-shop',
    provider: 'uber_places',
    categories: ['SUPERMARKET'],
  },
  {
    addressLine1: 'Jardim Triangulo',
    addressLine2: 'Taboão da Serra - SP, Brasil',
    confidence: 'HIGH',
    id: 'ChIJb8G6zoBUzpQRUIpzG2RrCho',
    provider: 'google_places',
    categories: ['AREAS_AND_BUILDINGS', 'LANDMARK', 'geography'],
  },
];

describe('parseLatLng', () => {
  it('reads a lat,lng pair and rejects addresses', () => {
    expect(parseLatLng('-23.5419961, -46.5926678')).toEqual({
      latitude: -23.5419961,
      longitude: -46.5926678,
    });
    expect(parseLatLng('Rua Herval, 247')).toBeNull();
  });
});

describe('pickPlace', () => {
  it('prefers a geography hit that matches the query over a nearby shop', () => {
    const picked = pickPlace(searchHits, 'jardim triangulo');
    expect(picked?.id).toBe('ChIJb8G6zoBUzpQRUIpzG2RrCho');
    expect(picked?.provider).toBe('google_places');
  });
});

describe('resolvePlace', () => {
  it('skips Uber search when the input is already coordinates', async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (url) => {
      calls.push(String(url));
      throw new Error(`unexpected fetch ${url}`);
    };

    await expect(
      resolvePlace({
        query: '-23.54,-46.59',
        type: 'pickup',
        fetchImpl,
        placeCache: null,
      }),
    ).resolves.toEqual({
      latitude: -23.54,
      longitude: -46.59,
      label: '-23.54,-46.59',
    });
    expect(calls).toEqual([]);
  });

  it('searches pudo then loads place details for an address', async () => {
    const fetchImpl: typeof fetch = async (url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (String(url).includes('/api/pudoLocationSearch')) {
        expect(body).toMatchObject({
          query: 'Jardim Triângulo',
          type: 'DROPOFF',
          latitude: -23.54,
          longitude: -46.59,
        });
        return new Response(JSON.stringify({ status: 'success', data: searchHits }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (String(url).includes('/api/loadTSPlaceDetails')) {
        expect(body).toMatchObject({
          id: 'ChIJb8G6zoBUzpQRUIpzG2RrCho',
          provider: 'google_places',
          type: 'destination',
          locale: 'pt-BR',
        });
        return new Response(
          JSON.stringify({
            status: 'success',
            data: {
              lat: -23.6345526,
              long: -46.788669,
              id: 'ChIJb8G6zoBUzpQRUIpzG2RrCho',
              provider: 'google_places',
              addressLine1: 'Jardim Triangulo',
              addressLine2: 'Taboão da Serra - SP, Brasil',
              title: 'Jardim Triangulo',
              fullAddress: 'Jardim Triangulo, Taboão da Serra - SP, Brasil',
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`unexpected fetch ${url}`);
    };

    await expect(
      resolvePlace({
        query: 'Jardim Triângulo',
        type: 'destination',
        bias: { latitude: -23.54, longitude: -46.59 },
        fetchImpl,
        placeCache: null,
      }),
    ).resolves.toEqual({
      latitude: -23.6345526,
      longitude: -46.788669,
      label: 'Jardim Triangulo, Taboão da Serra - SP, Brasil',
      id: 'ChIJb8G6zoBUzpQRUIpzG2RrCho',
      provider: 'google_places',
      source: 'SEARCH',
      addressLine1: 'Jardim Triangulo',
      addressLine2: 'Taboão da Serra - SP, Brasil',
    });
  });

  it('does not send the rider cookie to www.uber.com place APIs', async () => {
    const fetchImpl: typeof fetch = async (url, init) => {
      const headers = init?.headers as Record<string, string>;
      expect(headers.Cookie).toBeUndefined();
      if (String(url).includes('/api/pudoLocationSearch')) {
        return new Response(JSON.stringify({ status: 'success', data: searchHits }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          status: 'success',
          data: { lat: -23.63, long: -46.78, fullAddress: 'Jardim Triangulo' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    await resolvePlace({
      query: 'Jardim Triângulo',
      type: 'destination',
      cookie: 'sid=session-abc',
      fetchImpl,
      placeCache: null,
    });
  });

  it('throws a PT-BR error when search returns nothing', async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(JSON.stringify({ status: 'success', data: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });

    await expect(
      resolvePlace({
        query: 'lugar nenhum xyz',
        type: 'destination',
        fetchImpl,
        placeCache: null,
      }),
    ).rejects.toThrow(/Não achei o endereço "lugar nenhum xyz"/);
  });

  it('uses a cached place before calling Uber', async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new Error('should not fetch');
    };
    const cache = {
      get: async () => ({
        latitude: -23.53968,
        longitude: -46.5836874,
        label: 'Rua Herval, 1211 - Belém',
        id: '89c05a98-8d7e-a330-bd30-0207c7c0d007',
        provider: 'uber_places',
        source: 'SEARCH',
      }),
    };

    await expect(
      resolvePlace({
        query: 'Rua Herval, 1211',
        type: 'pickup',
        fetchImpl,
        placeCache: cache,
      }),
    ).resolves.toMatchObject({
      latitude: -23.53968,
      id: '89c05a98-8d7e-a330-bd30-0207c7c0d007',
      provider: 'uber_places',
    });
  });

  it('explains how to save the place when the details endpoint is gone', async () => {
    const fetchImpl: typeof fetch = async (url) => {
      if (String(url).includes('/api/pudoLocationSearch')) {
        return new Response(JSON.stringify({ status: 'success', data: searchHits }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          status: 'failure',
          data: {
            message: 'Missing RPC handler for loadTSPlaceDetails',
            code: 'ERR_MISSING_HANDLER',
          },
        }),
        { status: 404, statusText: 'Not Found', headers: { 'content-type': 'application/json' } },
      );
    };

    await expect(
      resolvePlace({
        query: 'Jardim Triângulo',
        type: 'destination',
        fetchImpl,
        placeCache: null,
      }),
    ).rejects.toThrow(/place-save\.mjs/);
  });
});
