# AGENTS.md

MCP stdio server for Uber. Official OAuth tools book sandbox rides. `uber_quote` reads live rider fares from `m.uber.com` using a Network Listener session cookie. `uber_chamar` requests a live web ride (`TripRequest`) only when `confirm=true`. `uber_status` reads GetStatus (accepted + ETA). `README.md` covers Uber developer setup and the OAuth flow.

## Commands

- Setup: `npm ci` — prefix with `NODE_ENV=development` if your shell sets `NODE_ENV=production` (it makes npm skip devDependencies and `prepare` fails without `tsc`).
- Test: `npm test`
- Lint: `npm run lint`
- Typecheck: `npm run typecheck`
- Format: `npm run format` (check: `npm run format:check`)
- Build: `npm run build`
- Full gate: `npm run lint && npm run format:check && npm run typecheck && npm test && npm run build`
- Live CLI (after `npm run build`): `node scripts/quote.mjs --origem … --destino … --paradas …` and `node scripts/chamar.mjs --destino … --produto Comfort --confirm`. Prints produto/R$/endereços; never uuid. Grok sandbox cannot read `ferramentas/mcp-uber`; copy dist+scripts to `~/.cache/mcp-uber` and point `[mcp_servers.uber] args` at that `dist/index.js`.

## Structure

- `src/index.ts` — bootstrap: dotenv, stdio transport, direct-execution guard
- `src/server.ts` — `createUberServer(uberClient, options?)`: wires tool list + call handlers into an MCP `Server`
- `src/tool-handlers.ts` — one handler per tool + `requireUserToken` lookups
- `src/tools.ts` — zod input schemas, zod→JSON schema conversion, `uberTools` definitions
- `src/config.ts` — `readUberConfig(env)`: env vars → `UberConfig` with defaults
- `src/uber-client.ts` — thin Uber HTTP client (axios)
- `src/quote.ts` — `uber_quote` orchestration (session → places → Products)
- `src/request-ride.ts` — `uber_chamar` orchestration (confirm → GetStatus → places → Products → TripRequest)
- `src/trip-status.ts` — `uber_status` (GetStatus → accepted / ETA)
- `src/trip-request.ts` — `buildTripRequestVariables` + `requireUberPlace`
- `src/web-session.ts` / `src/network-listener.ts` — rider cookie from NL; payment from `/api/endpoints` Products when the recent list is GetStatus-only; `readRiderHealth` diagnostics; never echo cookie or payment UUID
- `src/session-cache.ts` / `src/place-cache.ts` — 0600 local caches (`~/.config/mcp-uber/session.json`, `places.json`) that survive the NL window and the dead `loadTSPlaceDetails` endpoint; `scripts/place-save.mjs` registers places
- `src/http.ts` — `fetchWithTimeout` wrapper (UBER_HTTP_TIMEOUT_MS)
- `src/places.ts` / `src/graphql.ts` / `src/products.ts` / `src/queries.ts` — www place search + Products/GetStatus/TripRequest queries
- `src/oauth-callback-server.ts` — standalone local OAuth callback; excluded from `npm run build`
- Tests live in `tests/`; `tests/server.test.ts` drives tools over `InMemoryTransport`

## Conventions

- TypeScript ESM (NodeNext): relative imports must end in `.js`.
- Style enforced by Prettier, lint by ESLint — run them, do not hand-format.
- Files under 300 lines (hard cap 500); functions 4–20 lines, one job each.
- Grep-unique names; no `Manager` / `Service` / `util` as primary names.
- Errors include the offending value and the next action.

## Testing

- New behavior requires a new test; bugfixes require a regression test.
- Uber HTTP is mocked (`vi.mock('axios')` or injected `fetchImpl`); tests must run headless, with no credentials and no network.
- Token state is per `createUberServer` call — build a fresh server per test via `InMemoryTransport`.
- `uber_quote` / `uber_chamar` / `uber_status` inject `loadContext` + `fetchImpl` in tests. Never live-fire `TripRequest`. `uber_chamar` refuses unless `confirm=true` and GetStatus is idle (`Looking`).

## Boundaries

- Ask before: force-push, rewriting `main`, npm publish.
- Never commit `.env`, tokens or real Uber credentials.
- Never print NL cookies, `sid`, `jwt-session`, payment UUIDs, fare UUIDs, card PAN, driver or plate. The local session cache holds the rider cookie (0600) and must never be committed or echoed.
- `uber_chamar` is the live web request path. `uber_request_ride` stays OAuth sandbox.
- Pre-commit runs lint-staged + `npm test`; fix the failure instead of using `--no-verify`.
