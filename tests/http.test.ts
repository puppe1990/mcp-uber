import { describe, expect, it } from 'vitest';
import { fetchWithTimeout } from '../src/http.js';

describe('fetchWithTimeout', () => {
  it('returns the response when it resolves in time', async () => {
    const fetchImpl: typeof fetch = async () => new Response('ok', { status: 200 });

    const response = await fetchWithTimeout(fetchImpl, 'https://example.test', {}, 1000);

    expect(response.status).toBe(200);
  });

  it('aborts a hanging request with a descriptive error', async () => {
    const fetchImpl: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });

    await expect(fetchWithTimeout(fetchImpl, 'https://uber.test/graphql', {}, 5)).rejects.toThrow(
      'Uber request timeout após 5ms: https://uber.test/graphql',
    );
  });

  it('rethrows non-timeout failures unchanged', async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new Error('ECONNRESET');
    };

    await expect(fetchWithTimeout(fetchImpl, 'https://uber.test', {}, 1000)).rejects.toThrow(
      'ECONNRESET',
    );
  });
});
