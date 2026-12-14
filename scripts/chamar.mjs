#!/usr/bin/env node
import { parseChamarArgs } from '../dist/chamar-args.js';
import { requestRide } from '../dist/request-ride.js';

function publicRide(result) {
  return {
    produto: result.produto,
    preco: result.preco,
    origem: result.origem?.label,
    destino: result.destino?.label,
    paradas: (result.paradas || []).map((place) => place.label),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const input = parseChamarArgs(process.argv.slice(2));
  const result = await requestRide({
    destino: input.destino,
    origem: input.origem,
    paradas: input.paradas,
    produto: input.produto,
    confirm: input.confirm,
    dry_run: input.dry_run,
  });
  const output = input.json
    ? { ...result, rendezvous_fallback: result.rendezvous_fallback }
    : { ...publicRide(result), ...(result.dry_run ? { dry_run: true } : {}) };
  console.log(JSON.stringify(output, null, 2));
}
