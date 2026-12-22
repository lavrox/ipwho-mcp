/**
 * Hosted IPWho MCP server for mcp.ipwho.org (Cloudflare Worker, Streamable HTTP, stateless).
 *
 * Two ways in, both ending at the user's own IPWho.org API key (their plan quotas apply):
 *  1. Header access, unchanged: `X-API-Key: <key>` or `Authorization: Bearer <key>`. The key is
 *     forwarded to api.ipwho.org in X-API-Key and never stored.
 *  2. OAuth 2.1 (src/oauth.ts): Claude, ChatGPT and other OAuth clients register, send the user to
 *     /authorize to paste their key once, and then present an OAuth access token. The key is held in
 *     the grant's props, encrypted by the OAuth provider, in the OAUTH_KV namespace.
 *
 * - The key is never logged or put in a URL. The Worker holds no secrets of its own.
 * - Logging: one JSON line per request (logRequest below) with the HTTP method, path, status,
 *   duration and the MCP method/tool name. Never headers, the key, tokens, query strings, form
 *   bodies, tool arguments (the IPs users look up) or results.
 * - lookup_me is not offered: /me would return Cloudflare's IP, not the user's.
 */
import { getProvider } from "./oauth.js";
import { MCP_PATH, CORS_HEADERS, extractApiKey, json, rpcError, serveMcp, withCors, type Env } from "./http.js";

export { extractApiKey, type Env } from "./http.js";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const started = Date.now();
    const rpc = await describeRpc(request);
    let status = 500;
    try {
      const res = await route(request, env, ctx);
      status = res.status;
      return res;
    } finally {
      logRequest({ method: request.method, path: new URL(request.url).pathname, status, ms: Date.now() - started, rpc });
    }
  },
};

/** One safe log line per request. Only these fields; never headers, keys, tokens, query strings or tool arguments. */
export function logRequest(entry: { method: string; path: string; status: number; ms: number; rpc?: string[] }): void {
  console.log(JSON.stringify({ event: "mcp_request", ...entry, path: entry.path.slice(0, 64) }));
}

/** MCP JSON-RPC method names (and tool names for tools/call) from a POST /mcp body; nothing else. */
async function describeRpc(request: Request): Promise<string[] | undefined> {
  if (request.method !== "POST" || new URL(request.url).pathname !== MCP_PATH) return undefined;
  try {
    const body: unknown = await request.clone().json();
    const msgs = (Array.isArray(body) ? body : [body]).slice(0, 5) as Array<{ method?: unknown; params?: { name?: unknown } }>;
    return msgs.map((m) => {
      const method = typeof m?.method === "string" ? m.method.slice(0, 40) : "response";
      const tool = method === "tools/call" && typeof m.params?.name === "string" ? `:${m.params.name.slice(0, 40)}` : "";
      return method + tool;
    });
  } catch {
    return ["unparsed"];
  }
}

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);

  if (request.method === "OPTIONS" && (url.pathname === MCP_PATH || url.pathname === "/")) {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (url.pathname === MCP_PATH) return routeMcp(request, env, ctx, url);

  // Info page, /authorize, /oauth/*, /.well-known/*: the OAuth provider and its default handler (oauth.ts).
  if (url.pathname.startsWith(`${MCP_PATH}/`)) return json(404, { error: "not_found", mcp_endpoint: MCP_PATH });
  return getProvider(env).fetch(request, env, ctx);
}

async function routeMcp(request: Request, env: Env, ctx: ExecutionContext, url: URL): Promise<Response> {
  if (url.searchParams.has("apiKey") || url.searchParams.has("apikey") || url.searchParams.has("api_key")) {
    return json(400, rpcError(-32600, "Do not put your API key in the URL. Send it in the X-API-Key header or as Authorization: Bearer <key>."));
  }

  // 1. The user's own key in a header (unchanged behaviour).
  const apiKey = extractApiKey(request.headers);
  if (apiKey) return serveMcp(request, apiKey, env, "header");

  // 2. OAuth: a Bearer token in this server's format, or nothing at all (the provider answers 401 with
  //    the WWW-Authenticate pointer to its metadata). An expired or revoked token also ends in 401.
  const res = await getProvider(env).fetch(request, env, ctx);
  const sentCredentials = request.headers.has("authorization") || request.headers.has("x-api-key");
  if (res.status === 401 && !sentCredentials) {
    const headers = new Headers(res.headers);
    headers.set("Content-Type", "application/json");
    headers.delete("Content-Length");
    return withCors(
      new Response(
        JSON.stringify(rpcError(-32001, "Sign-in required. Connect with OAuth (you will be asked for your IPWho.org API key), or send your key in the X-API-Key header or as Authorization: Bearer <key>.")),
        { status: 401, headers },
      ),
    );
  }
  return withCors(res);
}
