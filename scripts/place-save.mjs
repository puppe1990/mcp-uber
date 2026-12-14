#!/usr/bin/env node
import {
  DEFAULT_PLACE_CACHE_PATH,
  putPlaceInCache,
  removePlaceFromCache,
} from '../dist/place-cache.js';
import { buildPlace, parsePlaceArgs } from '../dist/place-save-args.js';

if (import.meta.url === `file://${process.argv[1]}`) {
  const input = parsePlaceArgs(process.argv.slice(2));
  if (input.remove) {
    const removed = await removePlaceFromCache(input.query);
    console.log(JSON.stringify({ cache: DEFAULT_PLACE_CACHE_PATH, removed, query: input.query }));
  } else {
    const place = buildPlace(input);
    await putPlaceInCache(input.query, place);
    console.log(JSON.stringify({ cache: DEFAULT_PLACE_CACHE_PATH, saved: place }));
  }
}
