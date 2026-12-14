import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createUberServer } from '../src/server.js';
import { UberClient } from '../src/uber-client.js';
import type { QuoteDeps } from '../src/quote.js';
import type { UberConfig } from '../src/types.js';

const testConfig: UberConfig = {
  clientId: 'test-client-id',
  clientSecret: 'test-client-secret',
  redirectUri: 'http://localhost:3000/callback',
  apiBaseUrl: 'https://api.uber.test',
  authBaseUrl: 'https://auth.uber.test',
  environment: 'sandbox',
};

const expectedToolNames = [
  'uber_get_auth_url',
  'uber_set_access_token',
  'uber_get_price_estimates',
  'uber_request_ride',
  'uber_get_ride_status',
  'uber_cancel_ride',
  'uber_quote',
  'uber_chamar',
  'uber_status',
  'uber_health',
];

interface TestSession {
  client: Client;
  server: ReturnType<typeof createUberServer>;
}

async function createSession(quoteDeps?: QuoteDeps): Promise<TestSession> {
  const server = createUberServer(new UberClient(testConfig), { quoteDeps });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'mcp-uber-test', version: '0.0.0' });

  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  return { client, server };
}

function firstText(content: unknown): string {
  const blocks = content as Array<{ type: string; text?: string }>;
  return blocks[0]?.text ?? '';
}

describe('mcp-uber server', () => {
  let session: TestSession | undefined;

  afterEach(async () => {
    await session?.client.close();
    await session?.server.close();
    session = undefined;
  });

  it('lists all Uber tools with their input schemas', async () => {
    session = await createSession();

    const { tools } = await session.client.listTools();

    expect(tools.map((tool) => tool.name)).toEqual(expectedToolNames);

    const authTool = tools.find((tool) => tool.name === 'uber_get_auth_url');
    expect(authTool?.inputSchema).toEqual({
      type: 'object',
      properties: {
        userId: { type: 'string', description: 'Unique identifier for the user' },
      },
      required: ['userId'],
    });

    const rideTool = tools.find((tool) => tool.name === 'uber_request_ride');
    expect(rideTool?.inputSchema.required).toEqual([
      'userId',
      'productId',
      'startLatitude',
      'startLongitude',
      'endLatitude',
      'endLongitude',
    ]);
    expect(rideTool?.inputSchema.properties?.fareId).toEqual({
      type: 'string',
      description: 'Fare ID from price estimate',
    });

    const quoteTool = tools.find((tool) => tool.name === 'uber_quote');
    expect(quoteTool?.inputSchema.required).toEqual(['destino']);
    expect(quoteTool?.inputSchema.properties?.origem).toEqual({
      type: 'string',
      description: 'Origem da corrida (endereço ou lat,lng). Sem origem, usa a última da sessão.',
    });
    expect(quoteTool?.inputSchema.properties?.paradas).toEqual({
      type: 'array',
      items: { type: 'string' },
      description:
        'Paradas extras entre origem e destino, na ordem da viagem (endereço ou lat,lng).',
    });

    const chamarTool = tools.find((tool) => tool.name === 'uber_chamar');
    expect(chamarTool?.inputSchema.required).toEqual(['destino', 'confirm']);
    expect(chamarTool?.inputSchema.properties?.confirm).toEqual({
      type: 'boolean',
      description: 'Precisa ser true para disparar o TripRequest. Sem confirm=true a tool recusa.',
    });

    const statusTool = tools.find((tool) => tool.name === 'uber_status');
    expect(statusTool?.inputSchema.required).toEqual([]);
    expect(statusTool?.inputSchema.properties?.origem).toEqual({
      type: 'string',
      description:
        'Ponto para o GetStatus (endereço ou lat,lng). Sem origem, usa a última da sessão.',
    });
  });

  it('refuses uber_chamar without confirm true', async () => {
    session = await createSession({
      loadContext: async () => {
        throw new Error('should not load rider session');
      },
    });

    const result = await session.client.callTool({
      name: 'uber_chamar',
      arguments: { destino: 'Rua Herval, 1211', confirm: false },
    });

    expect(firstText(result.content)).toMatch(/confirm=true/);
  });

  it('returns web trip status without leaking the session cookie', async () => {
    session = await createSession({
      loadContext: async () => ({
        session: {
          cookie: 'sid=session-abc',
          userAgent: 'Mozilla/5.0 test',
          cityId: '458',
          requestId: 1,
          capturedAt: 1,
        },
        pickup: { latitude: -23.54, longitude: -46.59 },
      }),
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            data: {
              status: {
                clientStatus: 'WaitingForPickup',
                pollingIntervalMs: 4000,
                trip: {
                  clientStatus: 'WaitingForPickup',
                  eta: 3,
                  etaStringShort: '3 mins',
                  etaToDestination: 724,
                  fareString: 'R$21.93',
                  driver: { status: 'Accepted', name: 'SECRET_DRIVER' },
                },
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    });

    const result = await session.client.callTool({ name: 'uber_status', arguments: {} });
    const text = firstText(result.content);

    expect(text).toContain('WaitingForPickup');
    expect(text).toContain('"aceitou": true');
    expect(text).toContain('"eta_min": 3');
    expect(text).not.toContain('sid=session-abc');
    expect(text).not.toContain('SECRET_DRIVER');
  });

  it('returns the Uber authorization URL for a user', async () => {
    session = await createSession();

    const result = await session.client.callTool({
      name: 'uber_get_auth_url',
      arguments: { userId: 'user-1' },
    });
    const text = firstText(result.content);

    expect(text).toContain('https://auth.uber.test/oauth/v2/authorize');
    expect(text).toContain('client_id=test-client-id');
    expect(text).toContain('state=user-1');
  });

  it('stores an access token provided by the user', async () => {
    session = await createSession();

    const result = await session.client.callTool({
      name: 'uber_set_access_token',
      arguments: { userId: 'user-1', accessToken: 'token-123' },
    });

    expect(firstText(result.content)).toBe('Access token set successfully');
  });

  it('reports an error when the user is not authenticated', async () => {
    session = await createSession();

    const result = await session.client.callTool({
      name: 'uber_get_price_estimates',
      arguments: {
        userId: 'anonymous',
        startLatitude: -23.5,
        startLongitude: -46.6,
        endLatitude: -23.6,
        endLongitude: -46.7,
      },
    });

    expect(firstText(result.content)).toContain('User "anonymous" is not authenticated');
  });

  it('reports an error listing valid tools for an unknown tool', async () => {
    session = await createSession();

    const result = await session.client.callTool({ name: 'uber_nope', arguments: {} });
    const text = firstText(result.content);

    expect(text).toContain('Unknown tool: uber_nope');
    expect(text).toContain('uber_get_auth_url');
  });

  it('reports an error when required arguments are missing', async () => {
    session = await createSession();

    const result = await session.client.callTool({ name: 'uber_get_auth_url', arguments: {} });

    expect(firstText(result.content)).toMatch(/^Error: /);
  });

  it('returns web fare quotes without leaking the session cookie', async () => {
    session = await createSession({
      loadContext: async () => ({
        session: {
          cookie: 'sid=session-abc',
          userAgent: 'Mozilla/5.0 test',
          cityId: '458',
          requestId: 1,
          capturedAt: 1,
        },
        pickup: { latitude: -23.54, longitude: -46.59 },
      }),
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            data: {
              products: {
                defaultVVID: 3825,
                tiers: [
                  {
                    title: 'Economy',
                    products: [
                      {
                        id: 3825,
                        displayName: 'UberX',
                        isAvailable: true,
                        estimatedTripTime: 1000,
                        etaInMin: 4,
                        fares: [
                          { fare: 'R$20.00', fareAmountE5: 2000000, capacity: 4, hasPromo: false },
                        ],
                      },
                    ],
                  },
                ],
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    });

    const result = await session.client.callTool({
      name: 'uber_quote',
      arguments: { destino: '-23.63,-46.78' },
    });
    const text = firstText(result.content);

    expect(text).toContain('UberX');
    expect(text).toContain('R$20.00');
    expect(text).not.toContain('sid=session-abc');
  });
});
