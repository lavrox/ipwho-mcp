# Contributing to the IPWho.org IP Geolocation API MCP Server

Notes for maintainers. To use the server, see the [README](README.md).

## Development

```bash
npm install
npm run typecheck      # Node (stdio) and Cloudflare Workers types
npm test               # tests against a local mock API, local and hosted
npm run test:workerd   # the Worker in Cloudflare's local runtime (wrangler dev --local), against the mock
IPWHO_API_KEY=... npm run test:live   # live API through the local server (uses ~5 lookups)
```

## Publishing to npm

`server.json` (official MCP registry entry) and `mcpName` in `package.json` must keep the same name, `io.github.lavrox/ipwho-mcp`, and the versions must match. From a fresh clone of `main`: `npm ci && npm test && npm publish --access public`, then `cd packages/ipwho-mcp && npm publish --access public` (the alias depends on the exact version just published). Registry entry: `mcp-publisher login github`, then `mcp-publisher publish`.

## Deploying the hosted server

Merging to `main` runs `.github/workflows/deploy.yml`. It runs the tests, then `wrangler deploy`, then checks mcp.ipwho.org. It needs the repo secrets `CF_API_TOKEN` (a Cloudflare "Edit Cloudflare Workers" token that also has Zone → Workers Routes → Edit on ipwho.org) and `CF_ACCOUNT_ID`. The deploy attaches the custom domain `mcp.ipwho.org` itself (`routes` in `wrangler.jsonc`).

## Layout

`src/ipwho.ts` (API client) · `src/server.ts` (tool definitions, shared) · `src/stdio.ts` (local entry) · `src/worker.ts` (hosted entry, Cloudflare Worker) · `wrangler.jsonc` (Worker config; no secrets; Workers Logs on for our own log lines only).
