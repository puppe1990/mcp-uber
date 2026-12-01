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
  const result = await requestRide(parseChamarArgs(process.argv.slice(2)));
  console.log(JSON.stringify(publicRide(result), null, 2));
}
