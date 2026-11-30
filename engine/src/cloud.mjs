// Tovi in GitHub Codespaces: Tovi runs on a cloud computer and the tester's browser reaches it through GitHub's
// forwarded addresses, https://<codespace>-<port>.app.github.dev. Those addresses are private to the codespace's
// owner by default (GitHub signs them in first), and only lead to this codespace. Outside Codespaces every helper
// here falls back to plain localhost, so nothing changes on a designer's own computer.
const env = () => ({ on: process.env.CODESPACES === 'true', name: String(process.env.CODESPACE_NAME || '').toLowerCase(), domain: String(process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN || '').toLowerCase() });

export function inCodespace() {
  const e = env();
  return e.on && /^[a-z0-9-]+$/.test(e.name) && /^[a-z0-9.-]+$/.test(e.domain);
}

// The port this codespace's forwarded address points at ("<name>-5173.app.github.dev" → 5173), or null when the
// address isn't one of this codespace's.
export function cloudPort(host) {
  if (!inCodespace()) return null;
  const { name, domain } = env();
  const h = String(host || '').trim().toLowerCase().replace(/:443$/, '');
  if (!h.endsWith(`.${domain}`)) return null;
  const label = h.slice(0, -domain.length - 1);
  const m = label.match(/^(.+)-(\d{2,5})$/);
  return m && m[1] === name ? +m[2] : null;
}

// Where a browser reaches a port: GitHub's forwarded address in a codespace, localhost everywhere else.
export function publicUrl(port, pathname = '/') {
  if (!inCodespace()) return `http://localhost:${port}${pathname}`;
  const { name, domain } = env();
  return `https://${name}-${port}.${domain}${pathname}`;
}

// The domain Vite must accept requests for (its own host check) in a codespace.
export const cloudDomain = () => (inCodespace() ? env().domain : null);
