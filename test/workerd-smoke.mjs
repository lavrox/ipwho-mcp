// Runs the Worker in the real Cloudflare runtime (workerd, via `wrangler dev --local`)
// against the local mock API, then drives it with the official MCP client.
// Usage: npm run test:workerd   (no Cloudflare account needed; nothing is deployed)
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startMockApi, GOOD_KEY } from "./mock-api.mjs";
import { makeClient, initialize, callTool } from "./support/oauth-client.mjs";

const PORT = 8799;
try {
  await fetch(`http://127.0.0.1:${PORT}/`);
  console.error(`Port ${PORT} is already in use (a stale wrangler dev?). Stop it and retry.`);
  process.exit(1);
} catch { /* port free */ }
const api = await startMockApi();
const dev = spawn("npx", ["wrangler", "dev", "--local", "-c", "test/wrangler.dev.jsonc", "--port", String(PORT), "--ip", "127.0.0.1", "--var", `IPWHO_API_BASE:${api.base}`, "--var", `PUBLIC_ORIGIN:http://127.0.0.1:${PORT}`], {
  env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
  stdio: ["ignore", "pipe", "pipe"],
  detached: true, // own process group, so cleanup kills npx, wrangler AND workerd
});
const stopDev = () => { try { process.kill(-dev.pid, "SIGTERM"); } catch {} };
process.on("exit", stopDev);
let log = "";
dev.stdout.on("data", (d) => (log += d));
dev.stderr.on("data", (d) => (log += d));

const base = `http://127.0.0.1:${PORT}`;
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(`PASS ${name}`); } catch (e) { results.push(`FAIL ${name}: ${e.message}`); }
};

try {
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`${base}/`)).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }

  // Uses test/wrangler.dev.jsonc (no custom-domain route), so the Worker sees http://127.0.0.1:PORT.
  await check("info page", async () => assert.match((await (await fetch(`${base}/`)).json()).mcp_endpoint, /\/mcp$/));
  await check("no key -> 401 with an OAuth discovery pointer", async () => {
    const r = await fetch(`${base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: "{}" });
    assert.equal(r.status, 401);
    assert.match(r.headers.get("www-authenticate"), /resource_metadata="http:\/\/127\.0\.0\.1:8799\/\.well-known\/oauth-protected-resource\/mcp"/);
  });
  for (const [label, headers] of [["X-API-Key", { "X-API-Key": GOOD_KEY }], ["Bearer", { Authorization: `Bearer ${GOOD_KEY}` }]]) {
    await check(`${label}: initialize, list, lookup_ip, lookup_bulk`, async () => {
      const client = new Client({ name: "smoke", version: "0" });
      await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers } }));
      const { tools } = await client.listTools();
      assert.deepEqual(tools.map((t) => t.name).sort(), ["lookup_bulk", "lookup_ip"]);
      const one = await client.callTool({ name: "lookup_ip", arguments: { ip: "8.8.8.8", get: "geoLocation" } });
      assert.ok(!one.isError, one.content?.[0]?.text);
      assert.equal(JSON.parse(one.content[0].text).data.geoLocation.countryCode, "US");
      const bulk = await client.callTool({ name: "lookup_bulk", arguments: { ips: ["8.8.8.8", "1.1.1.1"] } });
      assert.equal(JSON.parse(bulk.content[0].text).data.responseArray.length, 2);
      const bad = await client.callTool({ name: "lookup_ip", arguments: { ip: "999.1.1.1" } });
      assert.equal(bad.isError, true);
      await client.close();
    });
  }
  await check("bad key -> tool error", async () => {
    const client = new Client({ name: "smoke", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { "X-API-Key": "sk.bad" } } }));
    const r = await client.callTool({ name: "lookup_ip", arguments: { ip: "8.8.8.8" } });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /rejected the API key/);
    await client.close();
  });
  // OAuth in the real runtime: real KV (miniflare), real crypto. Same flow as test/oauth.test.mjs.
  const oauth = makeClient((url, init) => fetch(url, init), base);
  let flow;
  await check("OAuth: discovery documents", async () => {
    const { prm, asm } = await oauth.metadata();
    assert.equal(prm.resource, `${base}/mcp`);
    assert.deepEqual(asm.code_challenge_methods_supported, ["S256"]);
    assert.ok(asm.registration_endpoint.endsWith("/oauth/register"));
  });
  await check("OAuth: register, consent page, key check, code, token", async () => {
    flow = await oauth.connect({ apiKey: GOOD_KEY });
    assert.equal(flow.page.status, 200, flow.page.html.slice(0, 200));
    assert.match(flow.page.html, /type="password"/);
    assert.equal(flow.done.status, 302, flow.done.html.slice(0, 300));
    assert.equal(flow.tok.status, 200);
  });
  await check("OAuth: MCP calls with the token reach the API with the stored key", async () => {
    const at = flow.tok.body.access_token;
    assert.equal((await oauth.mcpCall(at, initialize)).status, 200);
    const r = await (await oauth.mcpCall(at, callTool("lookup_ip", { ip: "8.8.8.8", get: "security" }))).json();
    assert.equal(JSON.parse(r.result.content[0].text).data.security.isThreat, "low");
    assert.equal(api.requests.at(-1).headers["x-api-key"], GOOD_KEY);
  });
  await check("OAuth: refresh rotates the token; revoked token -> 401", async () => {
    const r1 = await oauth.token({ grant_type: "refresh_token", refresh_token: flow.tok.body.refresh_token, client_id: flow.clientId, resource: oauth.resource });
    assert.equal(r1.status, 200);
    assert.equal((await oauth.mcpCall(r1.body.access_token, initialize)).status, 200);
    assert.equal((await oauth.revoke(r1.body.access_token, flow.clientId)).status, 200);
    assert.equal((await oauth.mcpCall(r1.body.access_token, initialize)).status, 401);
  });
  await check("OAuth: a bad key is refused on the consent page", async () => {
    const f = await oauth.connect({ apiKey: "sk.bad-key-for-smoke" });
    assert.equal(f.done.status, 200);
    assert.match(f.done.html, /did not accept that key/);
    assert.equal(f.code, null);
  });
  await check("no key, token or code in wrangler's console output", async () => {
    for (const secret of [GOOD_KEY, "sk.bad-key-for-smoke", flow.tok.body.access_token, flow.tok.body.refresh_token, flow.code]) assert.ok(!log.includes(secret));
  });
  await check("key never in an upstream URL, always in X-API-Key", async () => {
    assert.ok(api.requests.length > 0);
    for (const r of api.requests) {
      assert.ok(!/apikey|sk\./i.test(r.url), r.url);
      assert.ok(r.headers["x-api-key"]);
    }
  });
  await check("key never in wrangler's console output", async () => assert.ok(!log.includes(GOOD_KEY)));
} finally {
  stopDev();
  await api.close();
}
console.log(results.join("\n"));
if (results.some((r) => r.startsWith("FAIL"))) { console.log(log.slice(-3000)); process.exit(1); }
