import type { CachedPlace } from './place-cache.js';

const FLAGS = new Set([
  'query',
  'id',
  'provider',
  'lat',
  'lng',
  'label',
  'line1',
  'line2',
  'source',
]);

export interface PlaceSaveInput {
  remove: boolean;
  query?: string;
  id?: string;
  provider?: string;
  lat?: string;
  lng?: string;
  label?: string;
  line1?: string;
  line2?: string;
  source?: string;
}

export function parsePlaceArgs(argv: string[]): PlaceSaveInput {
  const input: PlaceSaveInput = { remove: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = argv[i + 1];
    if (flag === '--remove') {
      input.remove = true;
      continue;
    }
    if (!flag?.startsWith('--') || !FLAGS.has(flag.slice(2)) || !next) {
      throw new Error(`Argumento inválido: ${flag}. Use ${[...FLAGS].join(', ')} ou --remove.`);
    }
    input[flag.slice(2) as keyof PlaceSaveInput] = next as never;
    i += 1;
  }
  if (!input.query) throw new Error('Falta --query <endereço usado na cotação>.');
  return input;
}

export function buildPlace(input: PlaceSaveInput): CachedPlace {
  const missing = ['id', 'provider', 'lat', 'lng'].filter(
    (key) => input[key as keyof PlaceSaveInput] == null,
  );
  if (missing.length) {
    throw new Error(`Falta ${missing.map((key) => `--${key}`).join(', ')} para salvar o lugar.`);
  }
  const latitude = Number(input.lat);
  const longitude = Number(input.lng);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new Error(`Coordenadas inválidas: lat=${input.lat} lng=${input.lng}.`);
  }
  return {
    latitude,
    longitude,
    label: input.label ?? input.query ?? '',
    id: input.id as string,
    provider: input.provider as string,
    source: input.source ?? 'SEARCH',
    ...(input.line1 ? { addressLine1: input.line1 } : {}),
    ...(input.line2 ? { addressLine2: input.line2 } : {}),
  };
}
