# Contributing to the IPWho.org IP Geolocation API MCP Server

Notes for maintainers. To use the server, see the [README](README.md).

## Development

```bash
npm install
npm run typecheck      # Node (stdio) and Cloudflare Workers types
npm test               # tests against a local mock API: local, hosted, OAuth (in-memory KV) and bulk replies
npm run test:workerd   # the Worker in Cloudflare's local runtime (wrangler dev --local -c test/wrangler.dev.jsonc), against the mock, including the OAuth flow with real KV
IPWHO_API_KEY=... npm run test:live   # live API through the local server (uses ~5 lookups)
```

## Publishing to npm

`server.json` (official MCP registry entry) and `mcpName` in `package.json` must keep the same name, `io.github.lavrox/ipwho-mcp`, and the versions must match. From a fresh clone of `main`: `npm ci && npm test && npm publish --access public`, then `cd packages/ipwho-mcp && npm publish --access public` (the alias depends on the exact version just published). Registry entry: `mcp-publisher login github`, then `mcp-publisher publish`.

## Deploying the hosted server

Merging to `main` runs `.github/workflows/deploy.yml`. It runs the tests, then `wrangler deploy`, then checks mcp.ipwho.org. It needs the repo secrets `CF_API_TOKEN` (a Cloudflare "Edit Cloudflare Workers" token that also has Zone → Workers Routes → Edit on ipwho.org) and `CF_ACCOUNT_ID`. The deploy attaches the custom domain `mcp.ipwho.org` itself (`routes` in `wrangler.jsonc`).

**OAuth storage (KV).** The OAuth sign-in keeps its state in a Workers KV namespace bound as `OAUTH_KV`. `wrangler.jsonc` names the binding without an `id`, so the first deploy creates the namespace (`ipwho-mcp-oauth-kv`) and later deploys reuse it; for that the deploy token also needs Account → Workers KV Storage → Edit. To use a namespace made by hand instead (`npx wrangler kv namespace create OAUTH_KV`), add its `id` to the binding. Never delete the namespace casually: doing so disconnects every OAuth user, who then have to connect again. There are no Worker secrets.

**Trying OAuth locally.** `npx wrangler dev --local -c test/wrangler.dev.jsonc --port 8788 --var PUBLIC_ORIGIN:http://127.0.0.1:8788` (the dev config has no `mcp.ipwho.org` route, which would rewrite every request's host), then point the [MCP Inspector](https://modelcontextprotocol.io/docs/tools/inspector) at `http://127.0.0.1:8788/mcp`; it walks the sign-in page. Use a free test key and don't paste it anywhere that's logged.

## Layout

`src/ipwho.ts` (API client) · `src/bulk.ts` (compact bulk replies) · `src/server.ts` (tool definitions, shared) · `src/stdio.ts` (local entry) · `src/worker.ts` (hosted entry, Cloudflare Worker: routing and logging) · `src/http.ts` (MCP over HTTP, CORS, key extraction) · `src/oauth.ts` (OAuth provider config, sign-in handler, key check) · `src/consent-page.ts` (the sign-in page) · `wrangler.jsonc` (Worker config; no secrets; Workers Logs on for our own log lines only) · `test/` (tests; `test/support/` has the OAuth test client, an in-memory KV and a stub for `cloudflare:workers`).
