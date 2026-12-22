// In-memory stand-in for a Workers KV namespace: get (text/json), put (TTL + metadata), delete, list.
// Expiry follows Date.now(), so tests can move the clock.
export class MemoryKV {
  constructor() { this.map = new Map(); }
  async get(key, opts) {
    const type = typeof opts === "string" ? opts : opts?.type ?? "text";
    const e = this.#live(key);
    if (!e) return null;
    return type === "json" ? JSON.parse(e.value) : e.value;
  }
  async put(key, value, opts = {}) {
    let expires;
    if (opts.expirationTtl !== undefined) {
      if (opts.expirationTtl < 60) throw new Error("KV PUT failed: 400 Invalid expiration_ttl of " + opts.expirationTtl + ". Expiration TTL must be at least 60.");
      expires = Date.now() + opts.expirationTtl * 1000;
    } else if (opts.expiration !== undefined) expires = opts.expiration * 1000;
    this.map.set(key, { value: String(value), expires, metadata: opts.metadata });
  }
  async delete(key) { this.map.delete(key); }
  async list({ prefix = "", limit = 1000, cursor } = {}) {
    const names = [...this.map.keys()].filter((k) => k.startsWith(prefix) && this.#live(k)).sort();
    const start = cursor ? Number(cursor) : 0;
    const page = names.slice(start, start + limit);
    const done = start + limit >= names.length;
    return {
      keys: page.map((name) => ({ name, metadata: this.map.get(name).metadata, expiration: this.map.get(name).expires && Math.floor(this.map.get(name).expires / 1000) })),
      list_complete: done,
      cursor: done ? undefined : String(start + limit),
    };
  }
  #live(key) {
    const e = this.map.get(key);
    if (!e) return null;
    if (e.expires !== undefined && e.expires <= Date.now()) { this.map.delete(key); return null; }
    return e;
  }
  /** Everything stored, as one string, for "the key is not in storage in plain text" checks. */
  dump() { return JSON.stringify([...this.map.entries()]); }
  keys() { return [...this.map.keys()]; }
}
