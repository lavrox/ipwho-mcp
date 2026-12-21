# IPWho.org IP Geolocation API MCP Server

The official [MCP](https://modelcontextprotocol.io) server for the [IPWho.org](https://www.ipwho.org) IP geolocation API. It lets AI agents (Claude, Cursor, VS Code Copilot and other MCP clients) look up an IP address: location, timezone, currency, network (ASN and ISP) and basic VPN, Tor and threat-level signals, for one IP or up to 100 IPs in one call.

> **Status: v0.1.1.** The hosted server at `mcp.ipwho.org` is live. The npm package `@ipwho/mcp-server` is published from this repository; `ipwho-mcp` is an alias that runs the same server. Setup guide with per-client tabs: [ipwho.org/docs/api/mcp-server](https://www.ipwho.org/docs/api/mcp-server).

You need an IPWho.org API key ([sign up at ipwho.org](https://www.ipwho.org)). Every lookup counts against your plan's quota, the same as calling the API directly.

## Tools

| Tool | What it does | Local | Hosted |
|---|---|:-:|:-:|
| `lookup_ip` | One IPv4 or IPv6 address. Optional `get` field filter, e.g. `geoLocation,security`. | ✅ | ✅ |
| `lookup_bulk` | 1–100 addresses in one call. Results are in `data.responseArray`. | ✅ | ✅ |
| `lookup_me` | The public IP of the machine running the server. | ✅ | — |

`lookup_me` isn't offered on the hosted server: there it would look up Cloudflare's IP, not yours.

**What you get back:** two parts. First, the API's JSON, unchanged: `{ "success": true, "data": { … } }`, with the objects `geoLocation`, `timezone`, `flag`, `currency`, `connection`, `security` and `userAgent`. Field names keep their exact wire casing (`postal_Code`, `flag_Icon`, `asn_number`). See the [API docs](https://www.ipwho.org/docs). Second, a one-line attribution: `Data source: IPWho.org (https://www.ipwho.org)`.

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

The hosted server uses Streamable HTTP. Send your key in a header on every request, either `X-API-Key: YOUR_KEY` or `Authorization: Bearer YOUR_KEY`. Without a key it returns `401`. A key in the URL is refused.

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

In claude.ai and Claude Desktop, add it as a custom connector: on the Connectors page choose "Add custom connector", enter `https://mcp.ipwho.org/mcp`, set the sign-in method to "API key", paste your key and send it as "Authorization: Bearer". This uses the hosted server, so `lookup_me` isn't offered. On Team and Enterprise plans an owner adds the connector under Organization settings → Connectors, and everyone who uses it shares the key that owner pasted, and its quota. In Claude Desktop you can also run the local package instead (see above).

## Other AI tools

The Codex, Gemini CLI, Antigravity CLI and Grok Build commands below were run, and the config each one writes was checked; the xAI API example and the Kiro link follow each vendor's documentation. "Local" runs the npm package on your machine; "hosted" sends your key in a header to `https://mcp.ipwho.org/mcp`, where `lookup_me` isn't offered. A command or file that contains your key keeps it in plain text (in your shell history or the tool's config file), so keep those files out of version control.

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

### Antigravity CLI (Google)

Both commands write to `~/.gemini/config/mcp_config.json`.

```bash
# Local
agy mcp add -e IPWHO_API_KEY=YOUR_KEY ipwho -- npx -y @ipwho/mcp-server

# Hosted
agy mcp add --type http -H "X-API-Key: YOUR_KEY" ipwho https://mcp.ipwho.org/mcp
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

### ChatGPT and the grok.com app

- **ChatGPT:** custom MCP connectors sign in with OAuth or no sign-in, and OpenAI's documentation says ChatGPT can't present custom API keys. This server needs a key on every request, so it can't be used from ChatGPT at present. From OpenAI, use Codex (above).
- **grok.com:** xAI's documentation mentions API-key sign-in for custom connectors but not how the key is sent, so it isn't covered here. Grok Build and the xAI API (above) send the key in a header.

## Where to find it

- The official MCP registry: `io.github.lavrox/ipwho-mcp`
- npm: [`@ipwho/mcp-server`](https://www.npmjs.com/package/@ipwho/mcp-server)
- Glama: [glama.ai/mcp/servers/lavrox/ipwho-mcp](https://glama.ai/mcp/servers/lavrox/ipwho-mcp)

## Your key

- This server sends it to `api.ipwho.org` only, in the `X-API-Key` header, and never in a URL.
- It's never logged or echoed back in error messages.
- The hosted server is stateless: it keeps no sessions and stores nothing. Each request carries its own key, which is used for that request only.
- The hosted server logs one line per request for operations: the HTTP method, path, status, duration and the MCP method or tool name. It never logs headers, your key, the IP addresses you look up, or results. Cloudflare's automatic request logs are switched off.

## Privacy and support

- Privacy policy: [ipwho.org/legal/privacy-policy](https://www.ipwho.org/legal/privacy-policy)
- Support: [ipwho.org/contact](https://www.ipwho.org/contact). For bugs in this server, open an [issue](https://github.com/lavrox/ipwho-mcp/issues).

## Contributing

Building, testing, publishing and deploying: see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
