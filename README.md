# IPWho.org IP Geolocation API MCP Server

The official [MCP](https://modelcontextprotocol.io) server for the [IPWho.org](https://www.ipwho.org) IP geolocation API. It lets AI agents (Claude, Cursor, VS Code Copilot and other MCP clients) look up an IP address: location, timezone, currency, network (ASN and ISP) and basic VPN, Tor and threat-level signals, for one IP or up to 100 IPs in one call.

> **Status: v0.1.1.** The hosted server at `mcp.ipwho.org` is live. The npm package `@ipwho/mcp-server` is published from this repository; `ipwho-mcp` is an alias that runs the same server. Setup guide with per-client tabs: [ipwho.org/docs/api/mcp-server](https://www.ipwho.org/docs/api/mcp-server).

You need an IPWho.org API key ([sign up at ipwho.org](https://www.ipwho.org)). Every lookup counts against your plan's quota, the same as calling the API directly.

## Tools

| Tool | What it does | Local | Hosted |
|---|---|:-:|:-:|
| `lookup_ip` | One IPv4 or IPv6 address. Optional `get` field filter, e.g. `geoLocation,security`. | ✅ | ✅ |
| `lookup_bulk` | 1–100 addresses in one call. Results are in `data.responseArray`. Optional `get` keeps only some objects or fields; replies are compact by default (see below). | ✅ | ✅ |
| `lookup_me` | The public IP of the machine running the server. | ✅ | — |

`lookup_me` isn't offered on the hosted server: there it would look up Cloudflare's IP, not yours.

**What you get back:** two parts. First, the API's JSON, unchanged: `{ "success": true, "data": { … } }`, with the objects `geoLocation`, `timezone`, `flag`, `currency`, `connection`, `security` and `userAgent`. Field names keep their exact wire casing (`postal_Code`, `flag_Icon`, `asn_number`). See the [API docs](https://www.ipwho.org/docs). Second, a one-line attribution: `Data source: IPWho.org (https://www.ipwho.org)`.

**Compact bulk replies:** the API's `userAgent` object describes the request, not the IP, so `lookup_bulk` leaves it out unless you name it in `get`. With more than 25 addresses and no `get`, each result carries `geoLocation`, `connection` and `security` only, and a one-line note says so. Ask for other objects or single fields with `get`, for example `"timezone,currency"` or `"countryCode,asn_number"`. In a test with 100 addresses this cut one reply from 108,419 to 54,610 characters (about half), and `get: "countryCode,asn_number,isp"` to 12,950. `lookup_ip` replies are unchanged.

**Honest limits** (the tool descriptions tell the agent these too):

- IP geolocation is approximate, especially at city level. Many fields can be `null`; `region` and `city` often are.
- `connection.connection_type` is `Cable/DSL`, `Cellular`, `Corporate`, `Satellite` or `null`. `Corporate` also covers offices, VPNs and cloud networks, so it does not single out hosting providers.
- `security` is a basic signal: `isVpn` and `isTor` (true/false) and a coarse `isThreat` level (`low`/`medium`/`high`).
- Only JSON is returned. The API's XML and CSV formats aren't exposed.

## Local setup (npm package, runs on your machine)

The server reads your key from the `IPWHO_API_KEY` environment variable. Node.js 18 or later is required.

### Claude Code

```bash
claude mcp add ipwho --env IPWHO_API_KEY=YOUR_KEY -- npx -y @ipwho/mcp-server
```

Or install it as a plugin from this repository (hosted server; Claude Code asks for your key once and keeps it in its credential store):

```
/plugin install ipwho --marketplace lavrox/ipwho-mcp
```

### Claude Desktop

Settings → Developer → Edit Config (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "ipwho": {
      "command": "npx",
      "args": ["-y", "@ipwho/mcp-server"],
      "env": { "IPWHO_API_KEY": "YOUR_KEY" }
    }
  }
}
```

### Cursor

`~/.cursor/mcp.json` (all projects) or `.cursor/mcp.json` (one project):

```json
{
  "mcpServers": {
    "ipwho": {
      "command": "npx",
      "args": ["-y", "@ipwho/mcp-server"],
      "env": { "IPWHO_API_KEY": "YOUR_KEY" }
    }
  }
}
```

The repository is also a Cursor plugin: `.cursor-plugin/plugin.json` and `mcp.json` point at the hosted server at `https://mcp.ipwho.org/mcp` and ask for your API key once, which is sent in the `X-API-Key` header. `.mcp.json` is the same hosted setup for tools that read that file, with the key taken from the `IPWHO_API_KEY` environment variable.

### VS Code

`.vscode/mcp.json`. VS Code asks for the key once and stores it securely:

```json
{
  "inputs": [
    { "type": "promptString", "id": "ipwho-key", "description": "IPWho.org API key", "password": true }
  ],
  "servers": {
    "ipwho": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@ipwho/mcp-server"],
      "env": { "IPWHO_API_KEY": "${input:ipwho-key}" }
    }
  }
}
```

## Hosted setup (`https://mcp.ipwho.org/mcp`)

The hosted server uses Streamable HTTP. There are two ways to sign in:

1. **OAuth** (Claude, ChatGPT and other clients that support it): you are asked for your IPWho.org API key once, on a page at `mcp.ipwho.org`, and the client then holds an access token instead of your key. See [Connect with OAuth](#connect-with-oauth-claude-and-chatgpt).
2. **A key in a header** (Claude Code, Cursor, VS Code and other clients that let you set headers): send `X-API-Key: YOUR_KEY` or `Authorization: Bearer YOUR_KEY` on every request. A key in the URL is refused.

Without either it returns `401`.

### Connect with OAuth (Claude and ChatGPT)

The connector URL is `https://mcp.ipwho.org/mcp`. Leave any "client ID" or "client secret" boxes empty: the client registers itself.

- **Claude (claude.ai, Claude Desktop, mobile):** open [Customize > Connectors](https://claude.ai/customize/connectors), choose **Add** > **Add custom connector**, enter the URL, and keep the sign-in option marked **Detected** (OAuth). Click **Connect**. A page on `mcp.ipwho.org` asks for your IPWho.org API key; paste it and press **Connect**. On Team and Enterprise plans an Owner adds the connector under Organization settings > Connectors, and each member then connects with their own key.
- **Claude Code:** `claude mcp add --transport http ipwho https://mcp.ipwho.org/mcp`, then run `/mcp` inside Claude Code and choose **Authenticate** for `ipwho`.
- **ChatGPT:** open [ChatGPT Plugins](https://chatgpt.com/plugins), choose the plus button > **Add custom MCP server**, enter the URL and select OAuth as the authentication. Your plan or workspace policy decides whether custom servers are allowed. Follow OpenAI's [connect and test guide](https://developers.openai.com/apps-sdk/deploy/connect-chatgpt) if the menus have moved.
- **Any other client that supports MCP OAuth:** point it at the URL. Discovery is at `https://mcp.ipwho.org/.well-known/oauth-protected-resource/mcp`; registration is dynamic (RFC 7591) and PKCE (S256) is required.

How it works: the client registers itself, sends you to `https://mcp.ipwho.org/authorize`, and you paste your key there. The server checks it once with the IPWho.org API (`GET /me`, which counts as one request), stores it encrypted, and gives the client an access token (1 hour, refreshed automatically). Lookups then run with your key and count against your plan. If the key is wrong, the page says so and you can try again; Cancel sends you back to the client without connecting.

```bash
# Claude Code
claude mcp add --transport http ipwho https://mcp.ipwho.org/mcp --header "X-API-Key: YOUR_KEY"
```

```json
// Cursor (~/.cursor/mcp.json)
{ "mcpServers": { "ipwho": { "url": "https://mcp.ipwho.org/mcp", "headers": { "X-API-Key": "YOUR_KEY" } } } }
```

```json
// VS Code (.vscode/mcp.json), with the same "inputs" block as above
{ "servers": { "ipwho": { "type": "http", "url": "https://mcp.ipwho.org/mcp", "headers": { "X-API-Key": "${input:ipwho-key}" } } } }
```

In claude.ai and Claude Desktop you can also skip OAuth and add the connector with a pasted key: on the Connectors page choose "Add custom connector", enter `https://mcp.ipwho.org/mcp`, set the sign-in method to "API key", paste your key and send it as "Authorization: Bearer". This uses the hosted server, so `lookup_me` isn't offered. On Team and Enterprise plans an owner adds the connector under Organization settings → Connectors, and everyone who uses it shares the key that owner pasted, and its quota (with OAuth each member enters their own key). In Claude Desktop you can also run the local package instead (see above).

## Other AI tools

The `mcp add` commands for Codex, Gemini CLI, Antigravity CLI and Grok Build below were run, and the config each one writes was checked; the other setups on this page follow each vendor's documentation. "Local" runs the npm package on your machine; "hosted" sends your key in a header to `https://mcp.ipwho.org/mcp`, where `lookup_me` isn't offered. A command or file that contains your key keeps it in plain text (in your shell history or the tool's config file), so keep those files out of version control.

### OpenAI Codex (CLI and IDE extension)

Both commands write to `~/.codex/config.toml`.

```bash
# Local
codex mcp add ipwho --env IPWHO_API_KEY=YOUR_KEY -- npx -y @ipwho/mcp-server

# Hosted: Codex sends the IPWHO_API_KEY environment variable as "Authorization: Bearer",
# so it must be set wherever Codex starts (for example in your shell profile)
export IPWHO_API_KEY=YOUR_KEY
codex mcp add ipwho --url https://mcp.ipwho.org/mcp --bearer-token-env-var IPWHO_API_KEY
```

### Gemini CLI

On free and Google One accounts, Google has replaced Gemini CLI with Antigravity CLI (below).

Local, add to `~/.gemini/settings.json`:

```json
{
  "mcpServers": {
    "ipwho": {
      "command": "npx",
      "args": ["-y", "@ipwho/mcp-server"],
      "env": { "IPWHO_API_KEY": "YOUR_KEY" }
    }
  }
}
```

Hosted:

```bash
gemini mcp add --scope user --transport http --header "X-API-Key: YOUR_KEY" ipwho https://mcp.ipwho.org/mcp
```

Or install it as an extension (hosted server; it asks for your key and keeps it in the system keychain):

```bash
gemini extensions install https://github.com/lavrox/ipwho-mcp
```

### Antigravity CLI (Google)

Both commands write to `~/.gemini/config/mcp_config.json`.

```bash
# Local
agy mcp add -e IPWHO_API_KEY=YOUR_KEY ipwho -- npx -y @ipwho/mcp-server

# Hosted
agy mcp add --type http -H "X-API-Key: YOUR_KEY" ipwho https://mcp.ipwho.org/mcp
```

Or install it as a plugin (hosted server; it asks for your key in its setup dialog):

```bash
agy plugin install https://github.com/lavrox/ipwho-mcp
```

### Grok Build (xAI's `grok` CLI)

Local, add to `~/.grok/config.toml`:

```toml
[mcp_servers.ipwho]
command = "npx"
args = ["-y", "@ipwho/mcp-server"]
env = { IPWHO_API_KEY = "YOUR_KEY" }
```

Hosted:

```bash
grok mcp add --transport http ipwho https://mcp.ipwho.org/mcp --header "X-API-Key: YOUR_KEY"
```

### xAI API (remote MCP tool)

Add the hosted server to the `tools` array of a request. xAI's servers call `mcp.ipwho.org` for you, so your key goes to xAI in the request and is passed on to this server.

```json
{
  "type": "mcp",
  "server_url": "https://mcp.ipwho.org/mcp",
  "server_label": "ipwho",
  "headers": { "X-API-Key": "YOUR_KEY" }
}
```

### Kiro (Amazon)

[![Add to Kiro](https://kiro.dev/images/add-to-kiro.svg)](https://kiro.dev/launch/mcp/add?name=ipwho&config=%7B%22url%22%3A%22https%3A%2F%2Fmcp.ipwho.org%2Fmcp%22%2C%22headers%22%3A%7B%22X-API-Key%22%3A%22%24%7BIPWHO_API_KEY%7D%22%7D%2C%22disabled%22%3Afalse%2C%22autoApprove%22%3A%5B%5D%7D)

The button adds the hosted server to Kiro. It reads your key from the `IPWHO_API_KEY` environment variable instead of putting it in the link, so set that variable where Kiro starts (for example in your shell profile) before you click. Kiro asks you to approve the variable the first time; you can also add it under "Mcp Approved Env Vars" in Kiro's settings.

To add it by hand, put this in `~/.kiro/settings/mcp.json` (all projects) or `.kiro/settings/mcp.json` (one project):

```json
{
  "mcpServers": {
    "ipwho": {
      "url": "https://mcp.ipwho.org/mcp",
      "headers": { "X-API-Key": "${IPWHO_API_KEY}" }
    }
  }
}
```

### Zed

Add the hosted server to Zed's `settings.json` (open it with `zed: open settings`). The `headers` entry sends your key on every request:

```json
{
  "context_servers": {
    "ipwho": {
      "url": "https://mcp.ipwho.org/mcp",
      "headers": { "Authorization": "Bearer YOUR_KEY" }
    }
  }
}
```

You can also use Settings > AI > MCP Servers > Add Server > Add Remote Server. Zed lists the server's tools in the Agent panel once it connects. Zed's own extension list is not taking new MCP servers at the moment (it points to the official MCP registry, where this server is listed), so this settings entry is the way to add it. If you leave out `headers`, Zed's documentation says it starts the standard MCP sign-in flow; this server supports that sign-in (see [Connect with OAuth](#connect-with-oauth-claude-and-chatgpt)).

### goose

Open this address in your browser to add the hosted server in goose Desktop:

```
goose://extension?type=streamable_http&url=https%3A%2F%2Fmcp.ipwho.org%2Fmcp&id=ipwho&name=IPWho.org&description=IP%20geolocation%3A%20location%20and%20network%20data%20for%20an%20IP%20address&header=X-API-Key%3DYOUR_KEY
```

It carries a placeholder key: replace `YOUR_KEY` with yours in the extension's request headers. Or add it by hand to `~/.config/goose/config.yaml`:

```yaml
extensions:
  ipwho:
    name: IPWho.org
    type: streamable_http
    uri: https://mcp.ipwho.org/mcp
    headers:
      X-API-Key: YOUR_KEY
    enabled: true
    timeout: 300
```

With this URL and header the server answers the MCP handshake and lists its tools; without the header it returns `401`.

### ChatGPT and the grok.com app

- **ChatGPT:** it can't send an API key, so use [OAuth](#connect-with-oauth-claude-and-chatgpt) (above) with the hosted server. You can also use Codex (above).
- **grok.com:** xAI's documentation mentions API-key sign-in for custom connectors but not how the key is sent, so it isn't covered here. Grok Build and the xAI API (above) send the key in a header.

## Where to find it

- The official MCP registry: `io.github.lavrox/ipwho-mcp`
- npm: [`@ipwho/mcp-server`](https://www.npmjs.com/package/@ipwho/mcp-server)
- Glama: [glama.ai/mcp/servers/lavrox/ipwho-mcp](https://glama.ai/mcp/servers/lavrox/ipwho-mcp)

## Your key

- This server sends it to `api.ipwho.org` only, in the `X-API-Key` header, and never in a URL.
- It's never logged or echoed back in error messages.
- **Key in a header:** the hosted server keeps no sessions and stores nothing. Each request carries its own key, which is used for that request only.
- **OAuth:** the key you paste on the sign-in page is checked with the IPWho.org API, then stored in Cloudflare Workers KV inside your connection's record, encrypted with a key that only your access and refresh tokens can unwrap (Cloudflare's [workers-oauth-provider](https://github.com/cloudflare/workers-oauth-provider)). Tokens, codes and client secrets are stored only as hashes. The stored key is used only to run your lookups, and is deleted when the connection expires: 30 days after it was last used. To remove it sooner, email support (below). If the key stops being valid, lookups fail until you reconnect with a current key.
- The hosted server logs one line per request for operations: the HTTP method, path, status, duration and the MCP method or tool name. It never logs headers, your key, tokens, form fields, the IP addresses you look up, or results. Cloudflare's automatic request logs are switched off.

## Troubleshooting

- **"Couldn't reach the MCP server" or the connector won't add:** the URL must be exactly `https://mcp.ipwho.org/mcp` (with `/mcp`). Check https://mcp.ipwho.org in a browser: it should show a short JSON description. If you run a firewall, allow your client's outbound requests to `mcp.ipwho.org` on port 443.
- **The sign-in page says "did not accept that key":** copy the key again from your IPWho.org account (no spaces) and retry. Keys from other services don't work.
- **The sign-in page says the plan's request limit was reached:** the check costs one request, so a key whose daily or monthly limit is used up can't connect until the limit resets.
- **"This sign-in link can't be used":** the page expired (10 minutes), was already used, or was opened in a different browser from the one that started it. Go back to the client and press Connect again.
- **Tools say "IPWho.org rejected the API key" after it worked before:** the key was changed or revoked. Disconnect the connector and connect it again to enter the current key.
- **"Your IPWho.org plan's rate limit or quota was reached":** wait for the limit to reset or upgrade the plan. Every lookup counts, bulk lookups count once per IP.
- **Replies are missing fields in a bulk lookup:** that's intentional for large or default requests; see "Compact bulk replies" above and use `get`.
- **A header-based setup returns `401`:** the key header is missing or the client isn't sending it. `X-API-Key: YOUR_KEY` and `Authorization: Bearer YOUR_KEY` are both accepted; a key in the URL is refused.
- **Tools don't appear in ChatGPT or Claude after connecting:** remove the connector and add it again, then start a new conversation.

Still stuck? See Support below and include the time of the problem and which client you used. Never send your key.

## Privacy and support

- Privacy policy: [ipwho.org/legal/privacy-policy](https://www.ipwho.org/legal/privacy-policy)
- Support: [ipwho.org/contact](https://www.ipwho.org/contact) or info+support@lavrox.com. Security issues: security@lavrox.com. For bugs in this server, open an [issue](https://github.com/lavrox/ipwho-mcp/issues).

## Contributing

Building, testing, publishing and deploying: see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
