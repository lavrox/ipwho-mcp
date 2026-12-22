/**
 * Economical bulk replies (Anthropic Directory Policy 5.B: "frugal with tokens ... users should be
 * given options to exclude unnecessary text").
 *
 * The IPWho.org bulk endpoint returns every object for every IP (about 1,080 characters each), and
 * its `userAgent` object describes the caller's own request, not the IP that was looked up. So:
 *
 *  - `get` (same names as lookup_ip) keeps only the objects or fields asked for. Applied here,
 *    because the bulk endpoint has no `get` parameter.
 *  - With no `get`, up to BULK_FULL_MAX addresses return every object except `userAgent`.
 *  - With no `get` and more than BULK_FULL_MAX addresses, only geoLocation, connection and
 *    security are returned, and a one-line note says how to ask for more.
 *
 * Pure functions: no network, no key, no logging.
 */

/** Largest bulk request that still returns every object (minus userAgent) when `get` is omitted. */
export const BULK_FULL_MAX = 25;

/** What a bulk request over BULK_FULL_MAX addresses returns when `get` is omitted. */
export const BULK_DEFAULT_OBJECTS = ["geoLocation", "connection", "security"] as const;

/** Per-record keys that are always kept (they identify the record). */
const ALWAYS_KEEP = new Set(["ip", "success"]);

/** Objects left out of bulk records unless `get` names them. */
const OMIT_BY_DEFAULT = new Set(["userAgent"]);

export type ShapedBulk =
  | { ok: true; body: unknown; note?: string }
  | { ok: false; message: string };

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);

/** Split a validated `get` value ("geoLocation, security") into names. */
export function parseGet(get: string | undefined): string[] {
  return (get ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Shape a successful bulk reply. `count` is the number of addresses requested.
 * A body that does not look like {data:{responseArray:[...]}} is returned unchanged.
 */
export function shapeBulk(body: unknown, count: number, get?: string): ShapedBulk {
  const records = isRec(body) && isRec(body.data) && Array.isArray(body.data.responseArray) ? (body.data.responseArray as unknown[]) : undefined;
  if (!records || !isRec(body) || !isRec(body.data)) return { ok: true, body };

  const asked = parseGet(get);
  let names: Set<string> | undefined;
  let note: string | undefined;
  if (asked.length) {
    names = new Set(asked);
  } else if (count > BULK_FULL_MAX) {
    names = new Set(BULK_DEFAULT_OBJECTS);
    note =
      `To keep this reply short, ${count} addresses return ${BULK_DEFAULT_OBJECTS.join(", ")} only. ` +
      `Use "get" for other objects or fields, for example "timezone,currency,flag,userAgent".`;
  }

  const shaped = records.map((r) => (isRec(r) ? (names ? project(r, names) : dropDefaults(r)) : r));

  if (asked.length) {
    const found = new Set<string>();
    for (const r of records) if (isRec(r)) collectNames(r, found);
    const missing = asked.filter((n) => !found.has(n));
    if (missing.length === asked.length) {
      const first = records.find(isRec);
      const objects = first ? Object.keys(first).filter((k) => !ALWAYS_KEEP.has(k)) : [];
      return {
        ok: false,
        message:
          `None of the names in "get" matched a field: ${missing.slice(0, 5).join(", ")}. ` +
          (objects.length ? `Available objects: ${objects.join(", ")}. A field name inside an object, such as countryCode, also works.` : ""),
      };
    }
    if (missing.length) note = `Not found in the reply and left out: ${missing.slice(0, 5).join(", ")}.`;
  }

  return { ok: true, body: { ...body, data: { ...body.data, responseArray: shaped } }, note };
}

function dropDefaults(rec: Rec): Rec {
  return Object.fromEntries(Object.entries(rec).filter(([k]) => !OMIT_BY_DEFAULT.has(k)));
}

/** Keep identifying keys, any object named in `names`, and any named field inside the other objects. */
function project(rec: Rec, names: Set<string>): Rec {
  const out: Rec = {};
  for (const [k, v] of Object.entries(rec)) {
    if (ALWAYS_KEEP.has(k) || names.has(k)) {
      out[k] = v;
    } else if (isRec(v)) {
      const sub = Object.fromEntries(Object.entries(v).filter(([f]) => names.has(f)));
      if (Object.keys(sub).length) out[k] = sub;
    }
  }
  return out;
}

/** Every top-level key and every field name inside the objects of one record. */
function collectNames(rec: Rec, into: Set<string>): void {
  for (const [k, v] of Object.entries(rec)) {
    into.add(k);
    if (isRec(v)) for (const f of Object.keys(v)) into.add(f);
  }
}
