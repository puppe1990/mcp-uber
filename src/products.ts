export interface ProdutoCotacao {
  id: string;
  nome: string;
  faixa: string;
  preco: string | null;
  preco_e5: number | null;
  preco_reais: number | null;
  capacidade: number | null;
  eta_min: number | null;
  tempo_viagem_s: number | null;
  disponivel: boolean;
  promo: boolean;
  de?: string;
}

export interface CotacaoProdutos {
  default_vvid: string | null;
  produtos: ProdutoCotacao[];
}

export interface FareTicket extends ProdutoCotacao {
  is3p: boolean;
  city_id: string | null;
  product_uuid: string | null;
  parent_product_uuid: string | null;
  classification: string | null;
  fare_meta: string;
}

export interface CotacaoTickets {
  default_vvid: string | null;
  produtos: FareTicket[];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function graphqlErrorMessage(payload: Record<string, unknown>): string | null {
  const errors = payload.errors;
  if (!Array.isArray(errors) || errors.length === 0) return null;
  const messages = errors
    .map((error) => asRecord(error)?.message)
    .filter((message): message is string => typeof message === 'string');
  return messages.join('; ') || 'GraphQL error';
}

function productsNode(payload: unknown): Record<string, unknown> {
  const root = asRecord(payload);
  if (!root) {
    throw new Error('Resposta de produtos da Uber vazia.');
  }
  const data = asRecord(root.data) ?? root;
  const products = asRecord(data.products);
  if (!products) {
    throw new Error(graphqlErrorMessage(root) ?? 'Resposta de produtos da Uber sem products.');
  }
  return products;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function firstFare(product: Record<string, unknown>): Record<string, unknown> | null {
  return Array.isArray(product.fares) ? asRecord(product.fares[0]) : null;
}

function toProduto(product: Record<string, unknown>, faixa: string): ProdutoCotacao {
  const fare = firstFare(product);
  const fareAmountE5 = numberOrNull(fare?.fareAmountE5);
  const parsed: ProdutoCotacao = {
    id: String(product.id),
    nome: typeof product.displayName === 'string' ? product.displayName : '',
    faixa,
    preco: typeof fare?.fare === 'string' ? fare.fare : null,
    preco_e5: fareAmountE5,
    preco_reais: fareAmountE5 == null ? null : fareAmountE5 / 1e5,
    capacidade: numberOrNull(fare?.capacity),
    eta_min: numberOrNull(product.etaInMin),
    tempo_viagem_s: numberOrNull(product.estimatedTripTime),
    disponivel: product.isAvailable === true,
    promo: fare?.hasPromo === true,
  };
  if (typeof fare?.preAdjustmentValue === 'string' && fare.preAdjustmentValue) {
    parsed.de = fare.preAdjustmentValue;
  }
  return parsed;
}

export function parseProducts(payload: unknown): CotacaoProdutos {
  const products = productsNode(payload);
  const produtos: ProdutoCotacao[] = [];
  const tiers = Array.isArray(products.tiers) ? products.tiers : [];

  for (const tier of tiers) {
    const tierRecord = asRecord(tier);
    if (!tierRecord) continue;
    const faixa = typeof tierRecord.title === 'string' ? tierRecord.title : '';
    const tierProducts = Array.isArray(tierRecord.products) ? tierRecord.products : [];
    for (const raw of tierProducts) {
      const product = asRecord(raw);
      if (product) produtos.push(toProduto(product, faixa));
    }
  }

  return {
    default_vvid: products.defaultVVID == null ? null : String(products.defaultVVID),
    produtos,
  };
}

function toFareTicket(product: Record<string, unknown>, faixa: string): FareTicket | null {
  const fare = firstFare(product);
  const meta = fare?.meta;
  if (typeof meta !== 'string' || !meta) return null;
  return {
    ...toProduto(product, faixa),
    is3p: product.is3p === true,
    city_id: product.cityID == null ? null : String(product.cityID),
    product_uuid: typeof product.productUuid === 'string' ? product.productUuid : null,
    parent_product_uuid:
      typeof product.parentProductUuid === 'string' ? product.parentProductUuid : null,
    classification:
      typeof product.productClassificationTypeName === 'string'
        ? product.productClassificationTypeName
        : null,
    fare_meta: meta,
  };
}

export function parseFareTickets(payload: unknown): CotacaoTickets {
  const products = productsNode(payload);
  const produtos: FareTicket[] = [];
  const tiers = Array.isArray(products.tiers) ? products.tiers : [];

  for (const tier of tiers) {
    const tierRecord = asRecord(tier);
    if (!tierRecord) continue;
    const faixa = typeof tierRecord.title === 'string' ? tierRecord.title : '';
    const tierProducts = Array.isArray(tierRecord.products) ? tierRecord.products : [];
    for (const raw of tierProducts) {
      const product = asRecord(raw);
      if (!product) continue;
      const ticket = toFareTicket(product, faixa);
      if (ticket) produtos.push(ticket);
    }
  }

  return {
    default_vvid: products.defaultVVID == null ? null : String(products.defaultVVID),
    produtos,
  };
}

function foldNome(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

const PRODUCT_ALIASES: Record<string, string> = {
  x: 'uberx',
  'uber x': 'uberx',
};

function productNames(produtos: FareTicket[]): string {
  return produtos.map((item) => `${item.nome} (${item.id})`).join(', ') || 'nenhum';
}

export function pickFareTicket(
  produtos: FareTicket[],
  defaultVvid: string | null,
  produto?: string,
): FareTicket {
  const needle = produto?.trim() ? foldNome(produto) : '';
  if (needle) {
    const target = PRODUCT_ALIASES[needle] ?? needle;
    const match = produtos.find(
      (item) => foldNome(item.nome) === target || item.id === produto?.trim(),
    );
    if (match) return match;
    throw new Error(
      `Não achei o produto "${produto}" na grade da Uber. Disponíveis: ${productNames(produtos)}.`,
    );
  }
  const byDefault = produtos.find((item) => item.id === defaultVvid);
  if (byDefault) return byDefault;
  const uberx = produtos.find((item) => foldNome(item.nome) === 'uberx');
  if (uberx) return uberx;
  if (produtos[0]) return produtos[0];
  throw new Error('Não achei produto com tarifa na grade da Uber.');
}
