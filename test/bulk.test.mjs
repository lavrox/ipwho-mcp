// Economical bulk replies: what comes back by default, with `get`, and how much smaller it is.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import worker from "../dist/worker.js";
import { shapeBulk, BULK_FULL_MAX } from "../dist/bulk.js";
import { startMockApi, GOOD_KEY, bulkRecord } from "./mock-api.mjs";
import { MemoryKV } from "./support/memory-kv.mjs";

let api, env;
const ctx = { waitUntil() {}, passThroughOnException() {} };
before(async () => { api = await startMockApi(); env = { IPWHO_API_BASE: api.base, OAUTH_KV: new MemoryKV() }; });
after(async () => { await api.close(); });

const ips = (n) => Array.from({ length: n }, (_, i) => `10.${Math.floor(i / 250)}.${i % 250}.1`.replace(/^10\./, "8."));
const body = (n) => ({ success: true, data: { responseArray: ips(n).map(bulkRecord) } });
const len = (b) => JSON.stringify(b).length;

async function bulk(args) {
  const transport = new StreamableHTTPClientTransport(new URL("https://mcp.ipwho.org/mcp"), {
    requestInit: { headers: { "X-API-Key": GOOD_KEY } },
    fetch: (input, init) => worker.fetch(new Request(input, init), env, ctx),
  });
  const client = new Client({ name: "t", version: "0" });
  await client.connect(transport);
  const r = await client.callTool({ name: "lookup_bulk", arguments: args });
  await client.close();
  return r;
}

test("up to 25 addresses: every object except userAgent, in the API's own shape", () => {
  const r = shapeBulk(body(BULK_FULL_MAX), BULK_FULL_MAX);
  assert.ok(r.ok);
  assert.equal(r.note, undefined);
  const rec = r.body.data.responseArray[0];
  assert.deepEqual(Object.keys(rec).sort(), ["connection", "currency", "flag", "geoLocation", "ip", "security", "success", "timezone"]);
  assert.equal(rec.geoLocation.postal_Code, null, "nulls stay (the API's own signal for 'no value')");
  assert.equal(rec.flag.flag_Icon, "🇺🇸", "wire casing untouched");
});

test("more than 25 addresses: geoLocation, connection and security only, with a one-line note", () => {
  const r = shapeBulk(body(26), 26);
  assert.ok(r.ok);
  assert.match(r.note, /26 addresses return geoLocation, connection, security only/);
  assert.match(r.note, /"get"/);
  const rec = r.body.data.responseArray[0];
  assert.deepEqual(Object.keys(rec).sort(), ["connection", "geoLocation", "ip", "security", "success"]);
  assert.equal(rec.connection.asn_number, 15169);
});

test("get picks whole objects, single fields, or both; an explicit get is never trimmed further", () => {
  const objs = shapeBulk(body(60), 60, "timezone,flag");
  assert.deepEqual(Object.keys(objs.body.data.responseArray[0]).sort(), ["flag", "ip", "success", "timezone"]);
  assert.equal(objs.note, undefined);
  const fields = shapeBulk(body(3), 3, "countryCode,asn_number");
  assert.deepEqual(fields.body.data.responseArray[0].geoLocation, { countryCode: "US" });
  assert.deepEqual(fields.body.data.responseArray[0].connection, { asn_number: 15169 });
  const ua = shapeBulk(body(3), 3, "userAgent");
  assert.ok(ua.body.data.responseArray[0].userAgent, "userAgent comes back when asked for by name");
  const mixed = shapeBulk(body(3), 3, "security,countryCode");
  assert.deepEqual(Object.keys(mixed.body.data.responseArray[0]).sort(), ["geoLocation", "ip", "security", "success"]);
});

test("get that matches nothing -> a clear error that lists the available objects; partial matches get a note", () => {
  const none = shapeBulk(body(3), 3, "nonsense,alsonot");
  assert.equal(none.ok, false);
  assert.match(none.message, /None of the names in "get" matched/);
  assert.match(none.message, /geoLocation/);
  const some = shapeBulk(body(3), 3, "security,nonsense");
  assert.ok(some.ok);
  assert.match(some.note, /nonsense/);
});

test("a reply that is not in the bulk shape is returned untouched", () => {
  const odd = { success: true, data: { other: 1 } };
  const r = shapeBulk(odd, 3);
  assert.ok(r.ok);
  assert.equal(r.body, odd);
});

test("size: 100 addresses by default is less than half of the raw reply, with n and numbers", () => {
  const raw = body(100);
  const rawLen = len(raw);
  const def = shapeBulk(raw, 100);
  const defLen = len(def.body);
  const geoOnly = len(shapeBulk(raw, 100, "countryCode,asn_number").body);
  console.log(`# bulk n=100 (mock records): raw ${rawLen} chars, default ${defLen} chars (${Math.round((1 - defLen / rawLen) * 100)}% smaller), get="countryCode,asn_number" ${geoOnly} chars`);
  assert.ok(defLen < rawLen * 0.5, `${defLen} vs ${rawLen}`);
  assert.ok(geoOnly < defLen * 0.3);
  const small = shapeBulk(body(10), 10);
  assert.ok(len(small.body) < len(body(10)), "userAgent alone makes 10 addresses smaller too");
});

test("through the hosted server: default, get, bad get, and the source note stays last", async () => {
  const many = await bulk({ ips: ips(30) });
  assert.ok(!many.isError);
  assert.equal(many.content.length, 3);
  assert.match(many.content[1].text, /30 addresses return geoLocation, connection, security only/);
  assert.equal(many.content[2].text, "Data source: IPWho.org (https://www.ipwho.org)");
  assert.equal(JSON.parse(many.content[0].text).data.responseArray.length, 30);

  const few = await bulk({ ips: ["8.8.8.8", "1.1.1.1"], get: "timezone" });
  assert.equal(few.content.length, 2);
  const rec = JSON.parse(few.content[0].text).data.responseArray[0];
  assert.deepEqual(Object.keys(rec).sort(), ["ip", "success", "timezone"]);

  const bad = await bulk({ ips: ["8.8.8.8"], get: "geo Location!" });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /"get" must be comma-separated/);
  assert.ok(!api.requests.some((q) => q.url.includes("Location!")));

  const nothing = await bulk({ ips: ["8.8.8.8"], get: "zzz" });
  assert.equal(nothing.isError, true);
  assert.match(nothing.content[0].text, /Available objects/);
});
