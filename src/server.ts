import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { IpwhoClient, MAX_BULK_IPS, BAD_GET_MESSAGE, isValidGet, type IpwhoClientOptions, type IpwhoResult } from "./ipwho.js";
import { BULK_DEFAULT_OBJECTS, BULK_FULL_MAX, shapeBulk } from "./bulk.js";

export const SERVER_NAME = "ipwho";
export const SERVER_VERSION = "0.1.1";

/** Attribution line appended to every successful result (the API JSON itself stays unchanged). */
export const ATTRIBUTION = "Data source: IPWho.org (https://www.ipwho.org)";

export interface CreateServerOptions extends IpwhoClientOptions {
  /** Register lookup_me. True for the local package only: on a hosted server /me would see the host's IP, not the user's. */
  includeLookupMe: boolean;
}

/** Shared honesty notes, so every tool states the same limits. */
const FIELD_NOTES =
  "The response is the IPWho.org IP geolocation API's JSON, unchanged: {success, data:{...}}. Field names keep their " +
  "exact wire casing (for example postal_Code, flag_Icon, asn_number). Objects: geoLocation, timezone, flag, currency, " +
  "connection, security, userAgent. Many fields can be null (region and city often are). " +
  "connection.connection_type is one of Cable/DSL, Cellular, Corporate, Satellite, or null; Corporate also covers " +
  "offices, VPNs and cloud networks, so it does not single out hosting providers. " +
  "security is a basic signal: isVpn and isTor are booleans, and isThreat is a coarse level given as a string " +
  "(low, medium or high). " +
  "IP geolocation is approximate, especially at city level. Each call counts against the user's IPWho.org plan quota.";

export function createServer(opts: CreateServerOptions): McpServer {
  const client = new IpwhoClient(opts);
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "IPWho.org IP Geolocation API (https://www.ipwho.org). Use lookup_ip for one address, lookup_bulk for several" +
        (opts.includeLookupMe ? ", lookup_me for the user's own public IP" : "") +
        ". " + FIELD_NOTES,
    },
  );

  server.registerTool(
    "lookup_ip",
    {
      title: "IPWho.org: Look up an IP address",
      description:
        "Look up one IPv4 or IPv6 address: location, timezone, currency, network (ASN and ISP) and basic security signals. " +
        'Use "get" to return only some objects or fields, e.g. "geoLocation,security". ' + FIELD_NOTES,
      inputSchema: {
        ip: z.string().trim().min(2).max(64).describe('The IPv4 or IPv6 address, e.g. "8.8.8.8" or "2606:4700:4700::1111".'),
        get: z
          .string()
          .trim()
          .max(300)
          .optional()
          .describe('Optional comma-separated field filter passed to the API as ?get=, e.g. "geoLocation,timezone". Omit for everything.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
    },
    async ({ ip, get }) => toToolResult(await client.lookupIp(ip, get || undefined)),
  );

  server.registerTool(
    "lookup_bulk",
    {
      title: "IPWho.org: Look up many IP addresses",
      description:
        `Look up 1 to ${MAX_BULK_IPS} IPv4 or IPv6 addresses in one request. Results are in data.responseArray. ` +
        `Replies stay compact: userAgent (it describes the request, not the IP) is left out, and with more than ${BULK_FULL_MAX} addresses only ` +
        `${BULK_DEFAULT_OBJECTS.join(", ")} are returned. Use "get" to choose objects or fields. ` +
        "Each IP counts against the user's plan quota. " + FIELD_NOTES,
      inputSchema: {
        ips: z
          .array(z.string().trim().min(2).max(64))
          .min(1)
          .max(MAX_BULK_IPS)
          .describe(`The IP addresses to look up (max ${MAX_BULK_IPS}).`),
        get: z
          .string()
          .trim()
          .max(300)
          .optional()
          .describe('Optional comma-separated objects or fields to keep in each result, e.g. "geoLocation,timezone" or "countryCode,asn_number". Omit for the default set.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
    },
    async ({ ips, get }) => {
      if (get && !isValidGet(get)) return toToolResult({ ok: false, status: 400, message: BAD_GET_MESSAGE });
      const result = await client.lookupBulk(ips);
      if (!result.ok) return toToolResult(result);
      const shaped = shapeBulk(result.body, ips.length, get || undefined);
      if (!shaped.ok) return toToolResult({ ok: false, status: 400, message: shaped.message });
      return toToolResult({ ok: true, status: result.status, body: shaped.body }, shaped.note);
    },
  );

  if (opts.includeLookupMe) {
    server.registerTool(
      "lookup_me",
      {
        title: "IPWho.org: Look up my own IP",
        description:
          "Look up the public IP of the machine running this server (the user's own connection, or their VPN's exit address if a VPN is on). " +
          FIELD_NOTES,
        inputSchema: {},
        annotations: { readOnlyHint: true, openWorldHint: true },
      },
      async () => toToolResult(await client.lookupMe()),
    );
  }

  return server;
}

function toToolResult(result: IpwhoResult, note?: string): CallToolResult {
  if (!result.ok) return { isError: true, content: [{ type: "text", text: result.message }] };
  const text = typeof result.body === "string" ? result.body : JSON.stringify(result.body);
  return {
    content: [
      { type: "text", text },
      ...(note ? [{ type: "text" as const, text: note }] : []),
      { type: "text", text: ATTRIBUTION },
    ],
  };
}
