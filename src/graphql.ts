import {
  GRAPHQL_URL,
  SESSION_EXPIRED_MESSAGE,
  buildUberWebHeaders,
  type UberWebSession,
} from './web-session.js';

export interface GraphqlRequest {
  session: UberWebSession;
  operationName: string;
  query: string;
  variables: Record<string, unknown>;
  fetchImpl?: typeof fetch;
}

function parsePayload(raw: string): unknown {
  if (!raw) return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function isAuthFailure(status: number, payload: unknown): boolean {
  if (status === 401 || status === 403) return true;
  const text = JSON.stringify(payload ?? '').toLowerCase();
  return text.includes('unauthorized') || text.includes('not authenticated');
}

export async function postUberGraphql({
  session,
  operationName,
  query,
  variables,
  fetchImpl = fetch,
}: GraphqlRequest): Promise<unknown> {
  const response = await fetchImpl(GRAPHQL_URL, {
    method: 'POST',
    headers: buildUberWebHeaders(session),
    body: JSON.stringify({ operationName, variables, query }),
  });
  const payload = parsePayload(await response.text());
  if (isAuthFailure(response.status, payload)) {
    throw new Error(SESSION_EXPIRED_MESSAGE);
  }
  if (!response.ok) {
    throw new Error(
      `Uber GraphQL ${operationName} falhou: ${response.status} ${response.statusText}`,
    );
  }
  return payload;
}
