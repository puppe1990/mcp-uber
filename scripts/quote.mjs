#!/usr/bin/env node
import { quoteRide } from '../dist/quote.js';

export function parseQuoteArgs(argv) {
  const input = { paradas: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = argv[i + 1];
    if (flag === '--destino' && next) {
      input.destino = next;
      i += 1;
      continue;
    }
    if (flag === '--origem' && next) {
      input.origem = next;
      i += 1;
      continue;
    }
    if (flag === '--paradas' && next) {
      input.paradas.push(next);
      i += 1;
    }
  }
  if (!input.destino) {
    throw new Error('destino is required (got missing). Expected --destino <endereço>.');
  }
  return input;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = await quoteRide(parseQuoteArgs(process.argv.slice(2)));
  const produtos = (result.produtos || []).map((p) => ({
    nome: p.nome,
    preco: p.preco,
    eta_min: p.eta_min,
    disponivel: p.disponivel,
  }));
  console.log(
    JSON.stringify(
      {
        origem: result.origem?.label,
        destino: result.destino?.label,
        paradas: (result.paradas || []).map((p) => p.label),
        produtos,
      },
      null,
      2,
    ),
  );
}
