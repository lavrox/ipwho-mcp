/**
 * HTTP helpers shared by the Worker entry (worker.ts) and the OAuth module (oauth.ts):
 * CORS, JSON replies, credential extraction and the stateless MCP handler.
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createServer } from "./server.js";

export interface Env {
  /** Optional override of the upstream API, e.g. for staging or tests. Operator-set only; never taken from requests. */
  IPWHO_API_BASE?: string;
  /** Optional override of this server's public origin (tests and `wrangler dev`). Operator-set only. Default https://mcp.ipwho.org */
  PUBLIC_ORIGIN?: string;
  /** OAuth state: clients, grants and tokens. The user's key lives in a grant's props, which the provider encrypts. */
  OAUTH_KV: KVNamespace;
  /** Injected by the OAuth provider into every handler. */
  OAUTH_PROVIDER: import("@cloudflare/workers-oauth-provider").OAuthHelpers;
}

/** What an OAuth grant stores (encrypted by the provider): the user's IPWho.org API key. */
export interface AuthProps {
  apiKey: string;
}

export const MCP_PATH = "/mcp";
export const DEFAULT_ORIGIN = "https://mcp.ipwho.org";

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, X-API-Key, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, Mcp-Protocol-Version, WWW-Authenticate",
  "Access-Control-Max-Age": "86400",
};

export function publicOrigin(env: Pick<Env, "PUBLIC_ORIGIN">): string {
  return (env.PUBLIC_ORIGIN || DEFAULT_ORIGIN).replace(/\/+$/, "");
}

/** An OAuth access token issued by this server looks like `userId:grantId:secret`. IPWho.org API keys never contain a colon. */
export function looksLikeOAuthToken(token: string): boolean {
  return /^[^:\s]+:[^:\s]+:[^:\s]+$/.test(token);
}

/**
 * The user's own IPWho.org API key from `X-API-Key` or `Authorization: Bearer <key>`.
 * A Bearer value in this server's OAuth token format is NOT a key: it goes to the OAuth provider.
 */
export function extractApiKey(headers: Headers): string | undefined {
  const direct = headers.get("x-api-key")?.trim();
  if (direct) return direct;
  const auth = headers.get("authorization")?.trim();
  const m = auth?.match(/^Bearer\s+(\S+)$/i);
  if (m && !looksLikeOAuthToken(m[1])) return m[1];
  return undefined;
}

export function rpcError(code: number, message: string) {
  return { jsonrpc: "2.0", error: { code, message }, id: null };
}

export function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS, ...extra },
  });
}

export function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** How the caller proved who they are: their own key in a header, or an OAuth token whose grant holds the key. */
export type KeySource = "header" | "oauth";

const OAUTH_KEY_HELP = "Disconnect this connector and connect it again to enter a current key.";

/**
 * Serve one stateless MCP request with the user's IPWho.org key. A fresh server + transport per
 * request, so no key or state outlives the request. The key goes upstream in X-API-Key only.
 */
export async function serveMcp(request: Request, apiKey: string, env: Pick<Env, "IPWHO_API_BASE">, source: KeySource): Promise<Response> {
  // Stateless server: no standalone SSE stream (GET) and no sessions to delete (DELETE).
  if (request.method !== "POST") {
    return json(405, rpcError(-32000, "Method not allowed. This stateless MCP endpoint accepts POST only."), { Allow: "POST, OPTIONS" });
  }
  const server = createServer({
    apiKey,
    apiBase: env.IPWHO_API_BASE || undefined,
    includeLookupMe: false,
    rejectedKeyHelp: source === "oauth" ? OAUTH_KEY_HELP : undefined,
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    const res = await transport.handleRequest(request);
    return withCors(res);
  } finally {
    // JSON-response mode has finished writing by now; release the per-request server.
    await server.close().catch(() => {});
  }
}
