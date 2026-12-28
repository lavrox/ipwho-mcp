/**
 * The sign-in page at mcp.ipwho.org/authorize: asks the user for their IPWho.org API key.
 *
 * Look: IPWho.org's "Constellation Dark Glass v2" (same tokens as ipwho.org: --bg-deep, glass
 * borders, cyan accent, 6/8/12px radii). Self-contained on purpose: inline CSS, system fonts, no
 * scripts, no images, no third-party requests, so nothing can read the key from the page.
 *
 * Every string that came from the OAuth client (its name, redirect host) is escaped. The key is
 * never written into the page: after a failed check the field comes back empty.
 */

const SUPPORT_EMAIL = "info+support@lavrox.com";
const PRIVACY_URL = "https://lavrox.com/legal/privacy-policy";
const DOCS_URL = "https://www.ipwho.org/docs/api/mcp-server";
const FREE_PLAN_URL = "https://www.ipwho.org/free-plan";

/** Days of no use after which a connection (and the stored, encrypted key) expires. Keep in step with oauth.ts. */
export const IDLE_DAYS = 30;

export interface ConsentView {
  /** The OAuth client's name (self-asserted: escape). */
  clientName: string;
  /** Hostname the browser will be sent back to (MCP spec: must be shown). */
  redirectHost: string;
  /** The redirect goes to an app on the user's own computer. */
  redirectIsLoopback: boolean;
  /** Form handle from beginConsent(). */
  handle: string;
  /** Shown above the field after a failed attempt. Never contains the key. */
  error?: string;
}

export const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const CSS = `
:root{--bg-deep:#080d1a;--bg-surface:#0c1018;--text-primary:#e5e7eb;--text-secondary:#9ca3af;--text-dim:#6b7280;--text-inverse:#080d1a;
--accent:#22d3ee;--accent-glow:rgba(34,211,238,.2);--glass-bg:rgba(255,255,255,.03);--glass-border:rgba(255,255,255,.10);--danger:#ef4444;
--radius-sm:6px;--radius-md:8px;--radius-lg:12px;--font-sans:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
*{box-sizing:border-box}
html{color-scheme:dark}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--bg-deep);
background-image:radial-gradient(ellipse 60% 40% at 50% 0%,rgba(34,211,238,.10),transparent 70%);color:var(--text-primary);font:16px/1.55 var(--font-sans)}
main{width:100%;max-width:460px}
.brand{display:flex;align-items:center;gap:10px;margin:0 0 20px 4px;font-weight:600;letter-spacing:.01em}
.dot{width:8px;height:8px;border-radius:50%;background:var(--accent);box-shadow:0 0 10px var(--accent-glow)}
.gcard{background:var(--glass-bg);border:1px solid var(--glass-border);border-radius:var(--radius-md);padding:26px;backdrop-filter:blur(16px)}
h1{margin:0 0 10px;font-size:1.35rem;line-height:1.3}
p{margin:0 0 14px;color:var(--text-secondary)}
strong{color:var(--text-primary);font-weight:600}
label{display:block;margin:18px 0 6px;font-weight:600;font-size:.92rem}
input[type=password]{width:100%;padding:11px 12px;border-radius:var(--radius-sm);border:1px solid var(--glass-border);background:rgba(0,0,0,.35);
color:var(--text-primary);font:inherit;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.95rem}
input[type=password]:focus{outline:2px solid var(--accent);outline-offset:1px;border-color:transparent}
.hint{font-size:.85rem;color:var(--text-dim);margin:8px 0 0}
.hint a,.foot a,.small a{color:var(--accent);text-decoration:none}
.hint a:hover,.foot a:hover,.small a:hover{text-decoration:underline}
.error{margin:16px 0 0;padding:10px 12px;border-radius:var(--radius-sm);border:1px solid rgba(239,68,68,.45);background:rgba(239,68,68,.08);color:#fecaca;font-size:.92rem}
.warn{margin:0 0 14px;padding:10px 12px;border-radius:var(--radius-sm);border:1px solid rgba(255,255,255,.18);color:var(--text-primary);font-size:.9rem}
.actions{display:flex;gap:10px;margin-top:22px}
.btn{font:inherit;font-weight:600;border-radius:var(--radius-sm);padding:10px 18px;cursor:pointer;border:1px solid transparent}
.btn-primary{background:var(--accent);color:var(--text-inverse)}
.btn-primary:hover{box-shadow:0 0 22px var(--accent-glow)}
.btn-ghost{background:transparent;color:var(--text-secondary);border-color:var(--glass-border)}
.btn-ghost:hover{color:var(--text-primary);border-color:rgba(255,255,255,.2)}
.btn:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.small{font-size:.85rem;color:var(--text-dim);margin:18px 0 0}
.foot{margin:18px 4px 0;font-size:.85rem;color:var(--text-dim);display:flex;gap:16px;flex-wrap:wrap}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
`;

function shell(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
<div class="brand"><span class="dot" aria-hidden="true"></span><span>IPWho.org</span></div>
${body}
<div class="foot"><a href="${PRIVACY_URL}" rel="noopener">Privacy policy</a><a href="${DOCS_URL}" rel="noopener">MCP server docs</a></div>
</main>
</body>
</html>`;
}

/** The "paste your API key" page. */
export function renderConsentPage(view: ConsentView): string {
  const client = escapeHtml(view.clientName);
  const host = escapeHtml(view.redirectHost);
  const loopback = view.redirectIsLoopback
    ? `<div class="warn"><strong>This connects an app on your own computer.</strong> Continue only if you just started the sign-in from it.</div>`
    : "";
  const error = view.error ? `<div class="error" role="alert">${escapeHtml(view.error)}</div>` : "";
  return shell(
    `Connect ${view.clientName} to IPWho.org`,
    `<form class="gcard" method="post" autocomplete="off">
<h1>Connect ${client} to IPWho.org</h1>
<p>${client} will run IP lookups for you through the IPWho.org API, using your API key. Each lookup counts against your plan's quota.</p>
${loopback}
<input type="hidden" name="handle" value="${escapeHtml(view.handle)}">
<label for="api_key">Your IPWho.org API key</label>
<input id="api_key" name="api_key" type="password" required autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="200">
<p class="hint">Find it in your IPWho.org account. No key yet? <a href="${FREE_PLAN_URL}" rel="noopener">The free plan includes one</a>.</p>
${error}
<div class="actions">
<button class="btn btn-primary" type="submit" name="decision" value="approve">Connect</button>
<button class="btn btn-ghost" type="submit" name="decision" value="deny" formnovalidate>Cancel</button>
</div>
<p class="small"><strong>What happens to your key.</strong> It is checked once with IPWho.org, then stored encrypted and used only to run your lookups. It is not shown again and not written to logs. The connection expires after ${IDLE_DAYS} days without use, and the stored key is deleted then. To remove it sooner, email <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>.</p>
<p class="small">You will be sent back to <strong>${host}</strong> after you connect. The name "${client}" was supplied by the app, not checked by IPWho.org.</p>
</form>`,
  );
}

/** A plain page for a sign-in link that cannot be used (expired, already used, unknown app, bad redirect). */
export function renderErrorPage(message: string): string {
  return shell(
    "Sign-in link not usable",
    `<div class="gcard">
<h1>This sign-in link can't be used</h1>
<p>${escapeHtml(message)}</p>
<p class="small">Go back to the app you were connecting and start again. Need help? <a href="${DOCS_URL}#troubleshooting" rel="noopener">See troubleshooting</a> or email <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>.</p>
</div>`,
  );
}
