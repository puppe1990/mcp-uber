import { describe, expect, it } from 'vitest';
import { postUberGraphql } from '../src/graphql.js';
import { SESSION_EXPIRED_MESSAGE } from '../src/web-session.js';

const session = { cookie: 'sid=session-abc; jwt-session=jwt-abc', userAgent: null, cityId: '458' };

function post(fetchImpl: typeof fetch) {
  return postUberGraphql({
    session,
    operationName: 'Products',
    query: 'query Products { products { defaultVVID } }',
    variables: {},
    fetchImpl,
  });
}

describe('postUberGraphql', () => {
  it('surfaces the GraphQL message on a server error', async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          status: 'failure',
          data: { message: 'Missing RPC handler', code: 'ERR_MISSING_HANDLER' },
        }),
        { status: 500, statusText: 'Internal Server Error' },
      );

    await expect(post(fetchImpl)).rejects.toThrow(
      'Uber GraphQL Products falhou: 500 Internal Server Error (Missing RPC handler)',
    );
  });

  it('includes the first GraphQL errors entry', async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(JSON.stringify({ errors: [{ message: 'INTERNAL_ERROR' }] }), {
        status: 400,
        statusText: 'Bad Request',
      });

    await expect(post(fetchImpl)).rejects.toThrow(/Bad Request \(INTERNAL_ERROR\)/);
  });

  it('keeps the recapture message for 401 without echoing the payload', async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response('unauthorized sid=session-abc', { status: 401, statusText: 'Unauthorized' });

    await expect(post(fetchImpl)).rejects.toThrow(SESSION_EXPIRED_MESSAGE);
    await expect(post(fetchImpl)).rejects.not.toThrow(/sid=session-abc/);
  });
});
