/**
 * OAuth 2.1 sign-in for the hosted server, using Cloudflare's workers-oauth-provider.
 *
 * Why: Anthropic's directory policy asks remote servers that need sign-in to use OAuth, and ChatGPT
 * cannot send API keys at all. The user signs in once on /authorize by pasting their IPWho.org API
 * key; we check it with the API (GET /me), then store it as the grant's `props`, which the provider
 * encrypts with a key only the token holder can unwrap. Claude or ChatGPT then holds an OAuth
 * access token, never the key.
 *
 * Header access (X-API-Key, or Authorization: Bearer <key>) is untouched: worker.ts sends those
 * requests straight to the MCP handler and only OAuth-format tokens reach the provider.
 *
 * Never logged or shown: the key (only ever in the POST body, the upstream X-API-Key header and the
 * encrypted grant), the OAuth tokens, authorization codes. Registration is DCR (RFC 7591) on
 * /oauth/register; CIMD is off on purpose (it needs the global_fetch_strictly_public flag, which would
 * change how this Worker reaches api.ipwho.org).
 */
import { AuthorizationError, OAuthProvider, insufficientScope } from "@cloudflare/workers-oauth-provider";
import { DEFAULT_API_BASE, USER_AGENT } from "./ipwho.js";
import { renderConsentPage, renderErrorPage, IDLE_DAYS } from "./consent-page.js";
import { MCP_PATH, json, publicOrigin, serveMcp, type AuthProps, type Env } from "./http.js";
import { SERVER_NAME, SERVER_VERSION } from "./server.js";

export const OAUTH_SCOPE = "ipwho:lookup";
const SCOPES_SUPPORTED = [OAUTH_SCOPE, "offline_access"];
const DAY = 86_400;
const KEY_CHECK_TIMEOUT_MS = 8_000;

export type KeyCheck = { ok: true } | { ok: false; reason: "empty" | "rejected" | "busy" | "unreachable" };

/** Check the key with GET /me (200 = valid, 401 = not a key). Costs the user one request. Never logs the key. */
export async function verifyApiKey(key: string, env: Pick<Env, "IPWHO_API_BASE">): Promise<KeyCheck> {
  if (!key.trim()) return { ok: false, reason: "empty" };
  // Printable ASCII only (what can travel in a header): anything else cannot be an IPWho.org key.
  if (!/^[\x21-\x7e]{1,200}$/.test(key)) return { ok: false, reason: "rejected" };
  const base = (env.IPWHO_API_BASE || DEFAULT_API_BASE).replace(/\/+$/, "");
  let res: Response;
  try {
    res = await fetch(`${base}/me`, {
      method: "GET",
      headers: { "X-API-Key": key, Accept: "application/json", "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(KEY_CHECK_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  await res.body?.cancel().catch(() => {});
  if (res.ok) return { ok: true };
  if (res.status === 401 || res.status === 403) return { ok: false, reason: "rejected" };
  if (res.status === 429) return { ok: false, reason: "busy" };
  return { ok: false, reason: "unreachable" };
}

const KEY_MESSAGES: Record<Exclude<KeyCheck, { ok: true }>["reason"], string> = {
  empty: "Paste your IPWho.org API key to connect.",
  rejected: "IPWho.org did not accept that key. Check it and try again.",
  busy: "IPWho.org could not check the key right now because the plan's request limit was reached. Try again later.",
  unreachable: "We could not reach IPWho.org to check the key. Try again in a moment.",
};

function htmlResponse(status: number, html: string, base?: Headers): Response {
  const headers = new Headers(base);
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Content-Type-Options", "nosniff");
  if (!headers.has("Content-Security-Policy")) {
    headers.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
  }
  return new Response(html, { status, headers });
}

/** GET shows the page, POST checks the key and finishes (or denies) the authorization. */
export async function handleAuthorize(request: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  try {
    if (request.method === "GET") {
      const authRequest = await oauth.parseAuthRequest(request);
      const details = await oauth.describeConsent(authRequest);
      const consent = await oauth.beginConsent(authRequest);
      return htmlResponse(200, renderConsentPage({ ...details, handle: consent.handle }), consent.headers);
    }
    if (request.method !== "POST") return json(405, { error: "method_not_allowed" }, { Allow: "GET, POST" });

    const form = await request.formData();
    const handle = String(form.get("handle") ?? "");

    if (form.get("decision") !== "approve") {
      const denied = await oauth.denyConsent(request, handle);
      return new Response(null, { status: 302, headers: denied.headers });
    }

    // Check the key BEFORE using up the one-time handle, so a typo can be fixed on the same page.
    const key = String(form.get("api_key") ?? "").trim();
    const check = await verifyApiKey(key, env);
    if (!check.ok) {
      const authRequest = await oauth.parseAuthRequest(request); // the form posts to the same URL, query string included
      const details = await oauth.describeConsent(authRequest);
      return htmlResponse(200, renderConsentPage({ ...details, handle, error: KEY_MESSAGES[check.reason] }));
    }

    const requested = (await oauth.parseAuthRequest(request)).scope;
    const scope = requested.filter((s) => SCOPES_SUPPORTED.includes(s));
    const approved = await oauth.approveConsent(request, handle, { scope: scope.length ? scope : [OAUTH_SCOPE] });
    const props: AuthProps = { apiKey: key };
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      // Not derived from the key: grant metadata and userId are stored unencrypted.
      userId: crypto.randomUUID(),
      metadata: {},
      scope: approved.request.scope,
      props,
    });
    approved.headers.set("Location", redirectTo);
    approved.headers.set("Cache-Control", "no-store");
    return new Response(null, { status: 302, headers: approved.headers });
  } catch (error) {
    if (error instanceof AuthorizationError) {
      // Redirect back to the app only when the library says that is safe; otherwise show the problem here.
      if (error.redirectTo) return new Response(null, { status: 302, headers: { Location: error.redirectTo, "Cache-Control": "no-store" } });
      return htmlResponse(400, renderErrorPage(error.description || "The sign-in request is not valid."));
    }
    throw error;
  }
}

function infoPage(origin: string): Response {
  return json(200, {
    name: SERVER_NAME,
    version: SERVER_VERSION,
    mcp_endpoint: `${origin}${MCP_PATH}`,
    transport: "streamable-http",
    auth:
      "Connect with OAuth from a client that supports it (Claude, ChatGPT): you are asked for your IPWho.org API key once. " +
      "Or send your key in the X-API-Key header or as Authorization: Bearer <key>.",
    oauth: {
      protected_resource_metadata: `${origin}/.well-known/oauth-protected-resource${MCP_PATH}`,
      authorization_server_metadata: `${origin}/.well-known/oauth-authorization-server`,
    },
    docs: "https://www.ipwho.org/docs/api/mcp-server",
    privacy: "https://lavrox.com/legal/privacy-policy",
    source: "https://github.com/lavrox/ipwho-mcp",
  });
}

const providers = new Map<string, OAuthProvider<Env>>();

/** The provider for one public origin (built once per origin; production only ever has one). */
export function getProvider(env: Pick<Env, "PUBLIC_ORIGIN">): OAuthProvider<Env> {
  const origin = publicOrigin(env);
  let provider = providers.get(origin);
  if (!provider) {
    provider = new OAuthProvider<Env>({
      apiRoute: MCP_PATH,
      apiHandler: {
        async fetch(request, apiEnv, ctx) {
          const props = (ctx as unknown as { props?: AuthProps }).props;
          const auth = (ctx as unknown as { auth?: Parameters<typeof insufficientScope>[0] }).auth;
          if (!props?.apiKey) return json(401, { error: "invalid_token" });
          if (auth && !auth.scope.includes(OAUTH_SCOPE)) return insufficientScope(auth, [OAUTH_SCOPE]);
          return serveMcp(request, props.apiKey, apiEnv, "oauth");
        },
      },
      defaultHandler: {
        async fetch(request, defaultEnv) {
          const url = new URL(request.url);
          if (url.pathname === "/authorize") return handleAuthorize(request, defaultEnv);
          if (url.pathname === "/" && request.method === "GET") return infoPage(origin);
          return json(404, { error: "not_found", mcp_endpoint: MCP_PATH });
        },
      },
      authorizeEndpoint: "/authorize",
      tokenEndpoint: "/oauth/token",
      clientRegistrationEndpoint: "/oauth/register",
      scopesSupported: SCOPES_SUPPORTED,
      requiredScopes: [OAUTH_SCOPE],
      resourceMetadata: {
        resource: `${origin}${MCP_PATH}`,
        authorization_servers: [origin],
        resource_name: "IPWho.org IP Geolocation API MCP Server",
        bearer_methods_supported: ["header"],
      },
      accessTokenTTL: DAY / 24, // 1 hour; clients refresh
      refreshTokenTTL: IDLE_DAYS * DAY,
      refreshTokenIdleTTL: IDLE_DAYS * DAY, // a connection stays while used at least this often; then its stored key expires
    });
    providers.set(origin, provider);
  }
  return provider;
}
