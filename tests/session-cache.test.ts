import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createFileSessionCache,
  parseCachedContext,
  type CachedRiderContext,
} from '../src/session-cache.js';

const SAVED_AT = 1_700_000_000_000;
const entry: CachedRiderContext = {
  savedAt: SAVED_AT,
  session: {
    cookie: 'sid=session-abc; jwt-session=jwt-abc',
    userAgent: 'Mozilla/5.0 cache',
    cityId: '458',
  },
  payment: {
    paymentProfileUUID: 'pay-uuid-cache',
    profileType: 'Personal',
    profileUUID: 'profile-uuid-cache',
    uberCashToggleOn: true,
  },
  pickup: { latitude: -23.53968, longitude: -46.5836874 },
};

describe('parseCachedContext', () => {
  it('parses a fresh rider context', () => {
    expect(parseCachedContext(JSON.stringify(entry), SAVED_AT + 59_999, 60_000)).toEqual(entry);
  });

  it('drops entries older than the TTL', () => {
    expect(parseCachedContext(JSON.stringify(entry), SAVED_AT + 60_001, 60_000)).toBeNull();
  });

  it('rejects corrupt JSON and non-session cookies', () => {
    expect(parseCachedContext('not json', SAVED_AT, 60_000)).toBeNull();
    expect(
      parseCachedContext(
        JSON.stringify({ savedAt: SAVED_AT, session: { cookie: 'foo=bar' } }),
        SAVED_AT,
        60_000,
      ),
    ).toBeNull();
  });
});

describe('createFileSessionCache', () => {
  it('round-trips the context and writes a 0600 file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mcp-uber-session-'));
    const path = join(dir, 'session.json');
    const cache = createFileSessionCache({ path, ttlMs: 60_000, now: () => SAVED_AT });

    await cache.save(entry);
    await expect(cache.load()).resolves.toEqual(entry);
    expect((await stat(path)).mode & 0o777).toBe(0o600);

    await writeFile(path, 'not json');
    await expect(cache.load()).resolves.toBeNull();
    await rm(dir, { recursive: true, force: true });
  });

  it('returns null when the cache file does not exist', async () => {
    const cache = createFileSessionCache({
      path: join(tmpdir(), 'mcp-uber-missing', 'session.json'),
    });
    await expect(cache.load()).resolves.toBeNull();
  });
});
