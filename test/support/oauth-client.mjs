// A tiny OAuth 2.1 client for the tests: discovery, dynamic registration, PKCE, the consent page,
// code exchange, refresh and revocation. It takes any fetch-like function, so the same code drives
// the Worker in Node (worker.fetch) and in workerd (real HTTP).
import { createHash, randomBytes } from "node:crypto";

export function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

/** Cookie header value from a response's Set-Cookie headers (name=value pairs only). */
export function cookiesFrom(res) {
  const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  return list.map((c) => c.split(";")[0]).join("; ");
}

export function formBody(obj) {
  return new URLSearchParams(Object.entries(obj).filter(([, v]) => v !== undefined)).toString();
}

export function makeClient(doFetch, base) {
  const resource = `${base}/mcp`;
  return {
    resource,
    async metadata() {
      const prm = await (await doFetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json();
      const asm = await (await doFetch(`${base}/.well-known/oauth-authorization-server`)).json();
      return { prm, asm };
    },
    async register(redirectUris, name = "Test App") {
      const res = await doFetch(`${base}/oauth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_name: name, redirect_uris: redirectUris, grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }),
      });
      return { status: res.status, body: await res.json() };
    },
    authorizeUrl({ clientId, redirectUri, challenge, state = "st-123", scope = "ipwho:lookup", extra = {} }) {
      const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: "S256", state, scope, resource, ...extra });
      return `${base}/authorize?${q}`;
    },
    /** Open the consent page. Returns its HTML, the form handle and the browser cookie. */
    async openConsent(url) {
      const res = await doFetch(url);
      const html = await res.text();
      return { res, status: res.status, html, handle: html.match(/name="handle" value="([^"]+)"/)?.[1], cookie: cookiesFrom(res) };
    },
    /** Submit the consent form (as the browser would: same URL, cookie, urlencoded body). */
    async submitConsent(url, { handle, cookie, apiKey, decision = "approve" }) {
      const res = await doFetch(url, {
        method: "POST",
        redirect: "manual",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie },
        body: formBody({ handle, decision, api_key: apiKey }),
      });
      return { res, status: res.status, location: res.headers.get("location"), html: res.status === 302 ? "" : await res.text() };
    },
    async token(params) {
      const res = await doFetch(`${base}/oauth/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: formBody(params) });
      return { status: res.status, body: await res.json() };
    },
    async revoke(token, clientId) {
      const res = await doFetch(`${base}/oauth/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: formBody({ token, client_id: clientId, token_type_hint: "access_token" }) });
      return { status: res.status };
    },
    mcpCall(accessToken, rpc) {
      return doFetch(`${base}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
        body: JSON.stringify(rpc),
      });
    },
    /** The whole happy path: register, authorize with the key, exchange the code. */
    async connect({ apiKey, redirectUri = "https://claude.ai/api/mcp/auth_callback", name = "Claude" }) {
      const reg = await this.register([redirectUri], name);
      const clientId = reg.body.client_id;
      const { verifier, challenge } = pkce();
      const url = this.authorizeUrl({ clientId, redirectUri, challenge });
      const page = await this.openConsent(url);
      const done = await this.submitConsent(url, { handle: page.handle, cookie: page.cookie, apiKey });
      const code = done.location ? new URL(done.location).searchParams.get("code") : null;
      const tok = code ? await this.token({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier, resource }) : null;
      return { clientId, verifier, challenge, url, page, done, code, tok };
    },
  };
}

export const initialize = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } };
export const callTool = (name, args, id = 2) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
