// OAuth 2.1 sign-in for the hosted server: every path, driven through worker.fetch() in Node with an
// in-memory KV and the local mock API. (The same flow runs in the real workerd runtime in
// test/workerd-smoke.mjs.)
import { test, before, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import worker from "../dist/worker.js";
import { startMockApi, GOOD_KEY, REVOCABLE_KEY, BUSY_KEY, DOWN_KEY } from "./mock-api.mjs";
import { MemoryKV } from "./support/memory-kv.mjs";
import { makeClient, pkce, initialize, callTool } from "./support/oauth-client.mjs";

const ORIGIN = "https://mcp.ipwho.org";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
let api, env, kv, c;
const ctx = { waitUntil() {}, passThroughOnException() {} };
const workerFetch = (input, init) => worker.fetch(new Request(input, init), env, ctx);

before(async () => { api = await startMockApi(); });
after(async () => { await api.close(); });
beforeEach(() => {
  kv = new MemoryKV();
  env = { IPWHO_API_BASE: api.base, OAUTH_KV: kv };
  c = makeClient(workerFetch, ORIGIN);
});

/** Run a block with every console method captured; returns the captured text. */
async function capturingLogs(fn) {
  const lines = [];
  const saved = {};
  for (const m of ["log", "info", "warn", "error", "debug"]) { saved[m] = console[m]; console[m] = (...a) => { lines.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")); }; }
  try { await fn(); } finally { Object.assign(console, saved); }
  return lines.join("\n");
}

const toolText = async (res) => (await res.json()).result.content[0].text;

test("discovery: 401 challenge, protected resource and authorization server metadata", async () => {
  const res = await c.mcpCall(null, initialize);
  assert.equal(res.status, 401);
  const challenge = res.headers.get("www-authenticate");
  assert.match(challenge, /^Bearer /);
  assert.match(challenge, /resource_metadata="https:\/\/mcp\.ipwho\.org\/\.well-known\/oauth-protected-resource\/mcp"/);
  assert.match((await res.json()).error.message, /Sign-in required/);

  const { prm, asm } = await c.metadata();
  assert.equal(prm.resource, `${ORIGIN}/mcp`, "resource must equal the MCP URL exactly (Anthropic: authentication page)");
  assert.deepEqual(prm.authorization_servers, [ORIGIN]);
  assert.equal(asm.issuer, ORIGIN);
  assert.equal(asm.authorization_endpoint, `${ORIGIN}/authorize`);
  assert.equal(asm.token_endpoint, `${ORIGIN}/oauth/token`);
  assert.equal(asm.registration_endpoint, `${ORIGIN}/oauth/register`);
  assert.deepEqual(asm.code_challenge_methods_supported, ["S256"]);
  assert.ok(asm.grant_types_supported.includes("refresh_token"));
  assert.ok(asm.scopes_supported.includes("offline_access"));
});

test("dynamic client registration works for Claude's and ChatGPT's callback URLs", async () => {
  for (const uri of [CALLBACK, "https://chatgpt.com/connector/oauth/abc123", "https://chatgpt.com/connector_platform_oauth_redirect"]) {
    const r = await c.register([uri], "Some App");
    assert.equal(r.status, 201, uri);
    assert.ok(r.body.client_id);
    assert.deepEqual(r.body.redirect_uris, [uri]);
  }
});

test("full flow: consent page, key checked, token issued, MCP works with the stored key", async () => {
  const f = await c.connect({ apiKey: GOOD_KEY });

  // consent page content and safety headers
  assert.equal(f.page.status, 200);
  assert.match(f.page.html, /Connect Claude to IPWho\.org/);
  assert.match(f.page.html, /type="password"/);
  assert.match(f.page.html, /claude\.ai/, "the redirect hostname must be shown (MCP spec)");
  assert.doesNotMatch(f.page.html, /localhost/i, "no loopback warning for an https callback");
  assert.match(f.page.res.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.match(f.page.res.headers.get("cache-control"), /no-store/);
  assert.ok(!f.page.html.includes(GOOD_KEY));

  // authorization response
  assert.equal(f.done.status, 302);
  const loc = new URL(f.done.location);
  assert.equal(`${loc.origin}${loc.pathname}`, CALLBACK);
  assert.equal(loc.searchParams.get("state"), "st-123");
  assert.equal(loc.searchParams.get("iss"), ORIGIN);
  assert.ok(f.code);

  // the key was checked against /me, with the key in the header only
  const meCalls = api.requests.filter((r) => r.url === "/me" && r.headers["x-api-key"] === GOOD_KEY);
  assert.ok(meCalls.length >= 1);

  // tokens
  assert.equal(f.tok.status, 200);
  assert.equal(f.tok.body.token_type, "bearer");
  assert.ok(f.tok.body.access_token && f.tok.body.refresh_token);
  assert.ok(f.tok.body.expires_in <= 3600);

  // MCP with the OAuth token
  const before = api.requests.length;
  const init = await c.mcpCall(f.tok.body.access_token, initialize);
  assert.equal(init.status, 200);
  const list = await (await c.mcpCall(f.tok.body.access_token, { jsonrpc: "2.0", id: 2, method: "tools/list" })).json();
  assert.deepEqual(list.result.tools.map((t) => t.name).sort(), ["lookup_bulk", "lookup_ip"]);
  const call = await c.mcpCall(f.tok.body.access_token, callTool("lookup_ip", { ip: "8.8.8.8", get: "security" }));
  assert.equal(JSON.parse(await toolText(call)).data.security.isThreat, "low");
  const upstream = api.requests.slice(before).at(-1);
  assert.equal(upstream.url, "/ip/8.8.8.8?get=security");
  assert.equal(upstream.headers["x-api-key"], GOOD_KEY, "the user's stored key is what reaches the API");
  assert.ok(!JSON.stringify(upstream).includes(f.tok.body.access_token), "the OAuth token is never sent upstream");
});

test("consent page: client name is escaped and a localhost callback gets a warning", async () => {
  const reg = await c.register(["http://localhost:3118/callback"], '<script>alert(1)</script> "Evil"');
  const { challenge } = pkce();
  const page = await c.openConsent(c.authorizeUrl({ clientId: reg.body.client_id, redirectUri: "http://localhost:3118/callback", challenge }));
  assert.equal(page.status, 200);
  assert.ok(!page.html.includes("<script>alert(1)</script>"));
  assert.match(page.html, /&#60;script&#62;alert\(1\)&#60;\/script&#62;/);
  assert.match(page.html, /connects an app on your own computer/);
  assert.match(page.html, /<strong>localhost<\/strong>/);
});

test("Claude Code's loopback redirect works on any port", async () => {
  const reg = await c.register(["http://localhost/callback"], "Claude Code");
  const { challenge } = pkce();
  const url = c.authorizeUrl({ clientId: reg.body.client_id, redirectUri: "http://localhost:3118/callback", challenge });
  const page = await c.openConsent(url);
  assert.equal(page.status, 200, page.html.slice(0, 300));
  const done = await c.submitConsent(url, { handle: page.handle, cookie: page.cookie, apiKey: GOOD_KEY });
  assert.equal(done.status, 302);
  assert.equal(new URL(done.location).origin, "http://localhost:3118");
});

test("bad key: page comes back with an error, nothing is stored, the same page then accepts a good key", async () => {
  const reg = await c.register([CALLBACK]);
  const { challenge } = pkce();
  const url = c.authorizeUrl({ clientId: reg.body.client_id, redirectUri: CALLBACK, challenge });
  const page = await c.openConsent(url);
  const grantsBefore = kv.keys().filter((k) => k.startsWith("grant:")).length;

  const bad = await c.submitConsent(url, { handle: page.handle, cookie: page.cookie, apiKey: "sk.wrong-key-not-valid" });
  assert.equal(bad.status, 200);
  assert.match(bad.html, /did not accept that key/);
  assert.ok(!bad.html.includes("sk.wrong-key-not-valid"), "the typed key is never echoed back");
  assert.equal(kv.keys().filter((k) => k.startsWith("grant:")).length, grantsBefore, "no grant for a bad key");
  assert.match(bad.html, new RegExp(`name="handle" value="${page.handle}"`), "same one-time handle, so the user can retry");

  const good = await c.submitConsent(url, { handle: page.handle, cookie: page.cookie, apiKey: GOOD_KEY });
  assert.equal(good.status, 302);
  assert.ok(new URL(good.location).searchParams.get("code"));
});

test("empty or malformed key, plan limit reached and API down each give a clear message and no grant", async () => {
  const cases = [
    ["", /Paste your IPWho\.org API key/],
    ["   ", /Paste your IPWho\.org API key/],
    ["clé-ünïcode 🔑", /did not accept that key/],
    ["has a space", /did not accept that key/],
    ["x".repeat(300), /did not accept that key/],
    [BUSY_KEY, /request limit was reached/],
    [DOWN_KEY, /could not reach IPWho\.org/],
  ];
  for (const [key, message] of cases) {
    const reg = await c.register([CALLBACK]);
    const url = c.authorizeUrl({ clientId: reg.body.client_id, redirectUri: CALLBACK, challenge: pkce().challenge });
    const page = await c.openConsent(url);
    const r = await c.submitConsent(url, { handle: page.handle, cookie: page.cookie, apiKey: key });
    assert.equal(r.status, 200, key);
    assert.match(r.html, message, key);
    assert.ok(!r.html.includes(key.trim()) || key.trim() === "", "key not echoed");
  }
  assert.equal(kv.keys().filter((k) => k.startsWith("grant:")).length, 0);
});

test("Cancel sends access_denied back to the app and stores no grant", async () => {
  const reg = await c.register([CALLBACK]);
  const url = c.authorizeUrl({ clientId: reg.body.client_id, redirectUri: CALLBACK, challenge: pkce().challenge });
  const page = await c.openConsent(url);
  const r = await c.submitConsent(url, { handle: page.handle, cookie: page.cookie, apiKey: GOOD_KEY, decision: "deny" });
  assert.equal(r.status, 302);
  const loc = new URL(r.location);
  assert.equal(loc.searchParams.get("error"), "access_denied");
  assert.equal(loc.searchParams.get("state"), "st-123");
  assert.equal(kv.keys().filter((k) => k.startsWith("grant:")).length, 0);
});

test("unknown client or unregistered redirect URI: an error page here, never a redirect", async () => {
  const reg = await c.register([CALLBACK]);
  const bad = await workerFetch(c.authorizeUrl({ clientId: reg.body.client_id, redirectUri: "https://evil.example/cb", challenge: pkce().challenge }), { redirect: "manual" });
  assert.equal(bad.status, 400);
  assert.equal(bad.headers.get("location"), null);
  assert.match(await bad.text(), /This sign-in link can't be used/);
  const unknown = await workerFetch(c.authorizeUrl({ clientId: "no-such-client", redirectUri: CALLBACK, challenge: pkce().challenge }), { redirect: "manual" });
  assert.equal(unknown.status, 400);
  assert.equal(unknown.headers.get("location"), null);
});

test("PKCE is required and checked: wrong verifier -> invalid_grant, no challenge -> refused", async () => {
  const reg = await c.register([CALLBACK]);
  const clientId = reg.body.client_id;
  const { challenge } = pkce();
  const url = c.authorizeUrl({ clientId, redirectUri: CALLBACK, challenge });
  const page = await c.openConsent(url);
  const done = await c.submitConsent(url, { handle: page.handle, cookie: page.cookie, apiKey: GOOD_KEY });
  const code = new URL(done.location).searchParams.get("code");
  const wrong = await c.token({ grant_type: "authorization_code", code, redirect_uri: CALLBACK, client_id: clientId, code_verifier: pkce().verifier, resource: c.resource });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.error, "invalid_grant");

  const noPkce = await workerFetch(c.authorizeUrl({ clientId, redirectUri: CALLBACK, challenge: "x", extra: { code_challenge: "", code_challenge_method: "plain" } }), { redirect: "manual" });
  assert.ok(noPkce.status === 400 || noPkce.status === 302);
  if (noPkce.status === 302) assert.ok(new URL(noPkce.headers.get("location")).searchParams.get("error"));
});

test("an authorization code works once", async () => {
  const f = await c.connect({ apiKey: GOOD_KEY });
  const again = await c.token({ grant_type: "authorization_code", code: f.code, redirect_uri: CALLBACK, client_id: f.clientId, code_verifier: f.verifier, resource: c.resource });
  assert.equal(again.status, 400);
  assert.equal(again.body.error, "invalid_grant");
});

test("expired access token -> 401 invalid_token; refresh gives a new one; the old refresh token is rotated out", async () => {
  const f = await c.connect({ apiKey: GOOD_KEY });
  const { access_token: at1, refresh_token: rt1 } = f.tok.body;
  assert.equal((await c.mcpCall(at1, initialize)).status, 200);

  const now = Date.now();
  const clock = mock.method(Date, "now", () => now + 2 * 3600 * 1000);
  try {
    const expired = await c.mcpCall(at1, initialize);
    assert.equal(expired.status, 401);
    assert.match(expired.headers.get("www-authenticate"), /invalid_token/);
    assert.match(expired.headers.get("www-authenticate"), /resource_metadata=/);

    const r1 = await c.token({ grant_type: "refresh_token", refresh_token: rt1, client_id: f.clientId, resource: c.resource });
    assert.equal(r1.status, 200);
    assert.notEqual(r1.body.access_token, at1);
    assert.ok(r1.body.refresh_token && r1.body.refresh_token !== rt1, "refresh tokens rotate");
    assert.equal((await c.mcpCall(r1.body.access_token, initialize)).status, 200);

    // use the new refresh token once; the first one then stops working (rotation)
    const r2 = await c.token({ grant_type: "refresh_token", refresh_token: r1.body.refresh_token, client_id: f.clientId, resource: c.resource });
    assert.equal(r2.status, 200);
    const reuse = await c.token({ grant_type: "refresh_token", refresh_token: rt1, client_id: f.clientId, resource: c.resource });
    assert.equal(reuse.status, 400);
    assert.equal(reuse.body.error, "invalid_grant", "RFC 6749 code that Claude needs to start a fresh sign-in");
  } finally {
    clock.mock.restore();
  }
});

test("a connection idle for 30 days expires and its stored key goes with it", async () => {
  const f = await c.connect({ apiKey: GOOD_KEY });
  const now = Date.now();
  const clock = mock.method(Date, "now", () => now + 31 * 86400 * 1000);
  try {
    const r = await c.token({ grant_type: "refresh_token", refresh_token: f.tok.body.refresh_token, client_id: f.clientId, resource: c.resource });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, "invalid_grant");
    assert.equal((await c.mcpCall(f.tok.body.access_token, initialize)).status, 401);
    assert.equal(kv.keys().filter((k) => k.startsWith("grant:")).length, 0, "the grant (which holds the encrypted key) is gone");
  } finally {
    clock.mock.restore();
  }
});

test("a revoked token stops working at once", async () => {
  const f = await c.connect({ apiKey: GOOD_KEY });
  assert.equal((await c.mcpCall(f.tok.body.access_token, initialize)).status, 200);
  const rev = await c.revoke(f.tok.body.access_token, f.clientId);
  assert.equal(rev.status, 200);
  const after = await c.mcpCall(f.tok.body.access_token, initialize);
  assert.equal(after.status, 401);
  assert.match(after.headers.get("www-authenticate"), /invalid_token/);
});

test("garbage in OAuth token format -> 401 invalid_token (never treated as an API key)", async () => {
  const before = api.requests.length;
  const res = await c.mcpCall("aaa:bbb:ccc", initialize);
  assert.equal(res.status, 401);
  assert.match(res.headers.get("www-authenticate"), /invalid_token/);
  assert.equal(api.requests.length, before, "nothing was sent upstream");
});

test("a key revoked after connecting: the tool says so, tells the user to reconnect, and never shows a key", async () => {
  const f = await c.connect({ apiKey: REVOCABLE_KEY });
  assert.equal(f.tok.status, 200);
  const ok = await c.mcpCall(f.tok.body.access_token, callTool("lookup_ip", { ip: "8.8.8.8" }));
  assert.ok(!(await ok.clone().json()).result.isError);
  api.revoke(REVOCABLE_KEY);
  const res = await c.mcpCall(f.tok.body.access_token, callTool("lookup_ip", { ip: "8.8.8.8" }));
  const body = await res.json();
  assert.equal(body.result.isError, true);
  const text = body.result.content[0].text;
  assert.match(text, /rejected the API key/);
  assert.match(text, /Disconnect this connector and connect it again/);
  assert.ok(!text.includes(REVOCABLE_KEY));
});

test("header access is unchanged next to OAuth: X-API-Key, Bearer key, a bad key and no key", async () => {
  const viaHeader = await workerFetch(`${ORIGIN}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "X-API-Key": GOOD_KEY }, body: JSON.stringify(callTool("lookup_ip", { ip: "1.1.1.1" })) });
  assert.equal(viaHeader.status, 200);
  const viaBearer = await c.mcpCall(GOOD_KEY, callTool("lookup_ip", { ip: "1.1.1.1" }));
  assert.equal(viaBearer.status, 200);
  assert.equal(api.requests.at(-1).headers["x-api-key"], GOOD_KEY);
  const bad = await c.mcpCall("sk.not-valid-999", callTool("lookup_ip", { ip: "1.1.1.1" }));
  assert.equal((await bad.json()).result.isError, true);
  assert.equal((await c.mcpCall(null, initialize)).status, 401);
});

test("the key is in no log line and no stored value; tokens are stored hashed", async () => {
  let f;
  const logs = await capturingLogs(async () => {
    f = await c.connect({ apiKey: GOOD_KEY });
    await c.mcpCall(f.tok.body.access_token, callTool("lookup_ip", { ip: "9.9.9.9" }));
    await c.submitConsent(f.url, { handle: "stale", cookie: f.page.cookie, apiKey: "sk.typed-but-unused-key-77" }); // error path
    await c.token({ grant_type: "refresh_token", refresh_token: "bad:bad:bad", client_id: f.clientId }); // token error path
    await c.mcpCall("zzz:yyy:xxx", initialize); // invalid token path
    await c.revoke(f.tok.body.access_token, f.clientId);
  });
  for (const secret of [GOOD_KEY, "sk.typed-but-unused-key-77", f.tok.body.access_token, f.tok.body.refresh_token, f.code, f.verifier]) {
    assert.ok(!logs.includes(secret), `a secret leaked into the logs: ${secret.slice(0, 6)}...`);
  }
  assert.ok(logs.includes('"event":"mcp_request"'), "request log lines exist");
  const stored = kv.dump();
  for (const secret of [GOOD_KEY, f.tok.body.access_token, f.tok.body.refresh_token, f.code]) {
    assert.ok(!stored.includes(secret), "a secret is stored in plain text in KV");
  }
  assert.ok(kv.keys().some((k) => k.startsWith("grant:")), "the grant exists, with the key inside encrypted props");
});

test("info page lists the OAuth discovery URLs", async () => {
  const info = await (await workerFetch(`${ORIGIN}/`)).json();
  assert.equal(info.mcp_endpoint, `${ORIGIN}/mcp`);
  assert.equal(info.oauth.authorization_server_metadata, `${ORIGIN}/.well-known/oauth-authorization-server`);
  assert.match(info.auth, /OAuth/);
  assert.equal((await workerFetch(`${ORIGIN}/nope`)).status, 404);
  assert.equal((await workerFetch(`${ORIGIN}/mcp/extra`)).status, 404);
});

test("a good key with a stale or foreign handle is refused with an error page and stores nothing", async () => {
  const reg = await c.register([CALLBACK]);
  const url = c.authorizeUrl({ clientId: reg.body.client_id, redirectUri: CALLBACK, challenge: pkce().challenge });
  const page = await c.openConsent(url);
  const stale = await c.submitConsent(url, { handle: "not-a-real-handle", cookie: page.cookie, apiKey: GOOD_KEY });
  assert.equal(stale.status, 400);
  assert.match(stale.html, /This sign-in link can't be used/);
  const otherBrowser = await c.submitConsent(url, { handle: page.handle, cookie: "", apiKey: GOOD_KEY });
  assert.equal(otherBrowser.status, 400, "a handle only works in the browser that opened the page");
  assert.equal(kv.keys().filter((k) => k.startsWith("grant:")).length, 0);
});
