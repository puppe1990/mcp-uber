import { Tool } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

export const AuthorizeSchema = z.object({
  userId: z.string().describe('Unique identifier for the user'),
});

export const SetTokenSchema = z.object({
  userId: z.string().describe('Unique identifier for the user'),
  accessToken: z.string().describe('Uber access token for the user'),
});

export const PriceEstimateSchema = z.object({
  userId: z.string().describe('Unique identifier for the user'),
  startLatitude: z.number().describe('Starting location latitude'),
  startLongitude: z.number().describe('Starting location longitude'),
  endLatitude: z.number().describe('Destination latitude'),
  endLongitude: z.number().describe('Destination longitude'),
});

export const RequestRideSchema = z.object({
  userId: z.string().describe('Unique identifier for the user'),
  productId: z.string().describe('Uber product ID (from price estimates)'),
  startLatitude: z.number().describe('Starting location latitude'),
  startLongitude: z.number().describe('Starting location longitude'),
  endLatitude: z.number().describe('Destination latitude'),
  endLongitude: z.number().describe('Destination longitude'),
  fareId: z.string().optional().describe('Fare ID from price estimate'),
});

export const RideStatusSchema = z.object({
  userId: z.string().describe('Unique identifier for the user'),
  requestId: z.string().describe('Ride request ID'),
});

export const CancelRideSchema = z.object({
  userId: z.string().describe('Unique identifier for the user'),
  requestId: z.string().describe('Ride request ID to cancel'),
});

export const QuoteSchema = z.object({
  destino: z.string().describe('Destino da corrida (endereço ou lat,lng)'),
  origem: z
    .string()
    .optional()
    .describe('Origem da corrida (endereço ou lat,lng). Sem origem, usa a última da sessão.'),
  paradas: z
    .array(z.string())
    .optional()
    .describe('Paradas extras entre origem e destino, na ordem da viagem (endereço ou lat,lng).'),
  pago: z
    .boolean()
    .optional()
    .describe('Inclui a forma de pagamento da sessão na cotação (padrão: true quando existir).'),
});

export const ChamarSchema = z.object({
  destino: z.string().describe('Destino da corrida (endereço). lat,lng não tem id da Uber.'),
  origem: z
    .string()
    .optional()
    .describe('Origem da corrida (endereço). Sem origem, usa a última da sessão.'),
  paradas: z
    .array(z.string())
    .optional()
    .describe('Paradas extras entre origem e destino, na ordem da viagem (endereço).'),
  produto: z
    .string()
    .optional()
    .describe('Produto a chamar (nome ou id). Sem produto, usa o default da grade.'),
  confirm: z
    .boolean()
    .describe('Precisa ser true para disparar o TripRequest. Sem confirm=true a tool recusa.'),
  dry_run: z
    .boolean()
    .optional()
    .describe('Simula o pedido sem TripRequest: devolve produto, preço e rendezvous escolhidos.'),
});

export const HealthSchema = z.object({});

export const StatusSchema = z.object({
  origem: z
    .string()
    .optional()
    .describe('Ponto para o GetStatus (endereço ou lat,lng). Sem origem, usa a última da sessão.'),
});

interface JsonSchemaProperty {
  type: 'string' | 'number' | 'array' | 'boolean';
  items?: { type: 'string' };
  description?: string;
}

// MCP expects JSON Schema while inputs are authored as zod schemas. String, number and
// string[] properties are supported — extend here when a tool needs another input kind.
export function zodToJsonSchema(schema: z.ZodObject<z.ZodRawShape>): Tool['inputSchema'] {
  const properties: Record<string, JsonSchemaProperty> = {};
  const required: string[] = [];

  for (const [key, value] of Object.entries(schema.shape)) {
    const zodType = value as z.ZodTypeAny;
    const isOptional = zodType instanceof z.ZodOptional;
    const baseType = isOptional ? zodType.unwrap() : zodType;

    if (!isOptional) {
      required.push(key);
    }

    if (baseType instanceof z.ZodString) {
      properties[key] = { type: 'string' };
    } else if (baseType instanceof z.ZodNumber) {
      properties[key] = { type: 'number' };
    } else if (baseType instanceof z.ZodBoolean) {
      properties[key] = { type: 'boolean' };
    } else if (baseType instanceof z.ZodArray && baseType.element instanceof z.ZodString) {
      properties[key] = { type: 'array', items: { type: 'string' } };
    }

    const description = zodType._def.description;
    if (description && properties[key]) {
      properties[key].description = description;
    }
  }

  return { type: 'object', properties, required };
}

export const uberTools: Tool[] = [
  {
    name: 'uber_get_auth_url',
    description: 'Get the Uber authorization URL for user to authenticate',
    inputSchema: zodToJsonSchema(AuthorizeSchema),
  },
  {
    name: 'uber_set_access_token',
    description: 'Set the access token for a user after OAuth callback',
    inputSchema: zodToJsonSchema(SetTokenSchema),
  },
  {
    name: 'uber_get_price_estimates',
    description: 'Get price estimates for a ride between two locations',
    inputSchema: zodToJsonSchema(PriceEstimateSchema),
  },
  {
    name: 'uber_request_ride',
    description: 'Request an Uber ride',
    inputSchema: zodToJsonSchema(RequestRideSchema),
  },
  {
    name: 'uber_get_ride_status',
    description: 'Get the current status of a ride request',
    inputSchema: zodToJsonSchema(RideStatusSchema),
  },
  {
    name: 'uber_cancel_ride',
    description: 'Cancel an ongoing ride request',
    inputSchema: zodToJsonSchema(CancelRideSchema),
  },
  {
    name: 'uber_quote',
    description:
      'Consulta valores de corrida na Uber web com a sessão do Network Listener. Não pede a corrida.',
    inputSchema: zodToJsonSchema(QuoteSchema),
  },
  {
    name: 'uber_chamar',
    description:
      'Pede a corrida na Uber web (mutation TripRequest). Só dispara com confirm=true. Recusa se já tem corrida. Não é o OAuth sandbox uber_request_ride.',
    inputSchema: zodToJsonSchema(ChamarSchema),
  },
  {
    name: 'uber_status',
    description:
      'Lê GetStatus da corrida web: se o motorista aceitou e o ETA até o embarque. Não pede corrida. Não devolve nome, placa nem uuid.',
    inputSchema: zodToJsonSchema(StatusSchema),
  },
  {
    name: 'uber_health',
    description:
      'Diagnóstico da sessão web: sessão e pagamento presentes, idade da captura e origem (Network Listener ou cache). Não devolve cookie.',
    inputSchema: zodToJsonSchema(HealthSchema),
  },
];
