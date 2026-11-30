// Who may talk to Tovi's local servers (the start page on :4100 and the editor API at /__kerf on the app's port).
// "It's only on localhost" is not protection on its own: any web page the designer visits can send requests to
// localhost, and a page on another domain can point its own name at 127.0.0.1 (DNS rebinding). So every request
// must pass these checks, the standard ones for local developer servers:
//   1. Host is a loopback name (blocks DNS rebinding: the attacker's page would send its own domain as Host), or,
//      in GitHub Codespaces, this codespace's own private forwarded address.
//   2. A request that changes something must be JSON. Browsers can't send JSON to another site without first
//      asking permission (a CORS preflight), and Tovi never grants it. Plain form posts are refused.
//   3. If the browser says where the request came from (Origin), it must be this same server.
//   4. If the browser says the request is cross-site (Sec-Fetch-Site), it's refused, except opening a page by
//      following a link (a navigation), which can't read anything back.
// Tools on this Mac (curl, scripts) send no Origin and pass; they could read Tovi's files anyway.

import { cloudPort } from './cloud.mjs';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

// "localhost:5173" → "localhost"; "[::1]:4100" → "[::1]".
export function hostName(host) {
  const h = String(host || '').trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1);
  return h.split(':')[0];
}
const isLoopbackHost = (host) => { const n = hostName(host); return LOOPBACK.has(n) || n.endsWith('.localhost'); };
// In GitHub Codespaces the browser comes through this codespace's own forwarded address
// (<codespace>-<port>.app.github.dev), which only its owner can open. Nowhere else is that allowed.
const isOurHost = (host) => isLoopbackHost(host) || cloudPort(host) != null;
const portOf = (host) => { const m = String(host || '').match(/:(\d+)$/); return m ? +m[1] : null; };
// The page's own address. GitHub's forwarder may hand the request on as localhost:<port>; the page's forwarded
// address for that same port is still this server.
const sameServer = (origin, host) => origin.toLowerCase() === String(host).toLowerCase() || (cloudPort(origin) != null && cloudPort(origin) === (cloudPort(host) ?? portOf(host)));

// Returns null when the request may go ahead, or a short reason when it must be refused (send 403).
export function checkRequest(req) {
  const h = req.headers || {};
  if (!isOurHost(h.host)) return 'Tovi only answers requests addressed to localhost.';
  const site = String(h['sec-fetch-site'] || '');
  const mode = String(h['sec-fetch-mode'] || '');
  const changes = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  if (site === 'cross-site' && !(mode === 'navigate' && !changes)) return 'Tovi doesn’t accept requests from other websites.';
  if (h.origin && h.origin !== 'null') {
    let o;
    try { o = new URL(h.origin); } catch { return 'Tovi doesn’t accept requests from other websites.'; }
    if (!sameServer(o.host, h.host) || !isOurHost(o.host)) return 'Tovi doesn’t accept requests from other websites.';
  } else if (h.origin === 'null' && changes) return 'Tovi doesn’t accept requests from other websites.';
  if (changes && !/^application\/json\b/i.test(String(h['content-type'] || ''))) return 'Tovi only accepts JSON requests.';
  return null;
}

// Read a JSON body with a size cap. Rejects with a KerfError-like { status } so callers answer 400/413
// instead of crashing.
export function readJson(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    let done = false;
    const fail = (status, message) => { if (done) return; done = true; const e = new Error(message); e.status = status; reject(e); };
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { fail(413, 'That request is too large.'); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (done) return;
      const s = Buffer.concat(chunks).toString('utf8');
      if (!s) { done = true; return resolve({}); }
      try { const v = JSON.parse(s); done = true; resolve(v && typeof v === 'object' ? v : {}); } catch { fail(400, 'That request wasn’t valid JSON.'); }
    });
    req.on('error', () => fail(400, 'The request was interrupted.'));
  });
}
