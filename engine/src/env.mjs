// Where Tovi keeps AI and photo keys: one line per key, readable only by this Mac user, never committed and
// never sent back to the browser. Running from the code folder it's engine/.env (git-ignored); the Mac app sets
// TOVI_ENV to ~/Kerf/.env so keys survive app updates (an app bundle is replaced on every update).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ENV_FILE = process.env.TOVI_ENV || path.join(path.dirname(fileURLToPath(import.meta.url)), '../.env');

export function readEnvFile() { try { return fs.readFileSync(ENV_FILE, 'utf8'); } catch { return ''; } }
// Keys are read on each request, so saving one takes effect at once.
export function envKey(name) { return readEnvFile().match(new RegExp(`^${name}=(\\S+)`, 'm'))?.[1] || null; }
// Save one value; the others are left exactly as they were.
export function saveEnv(name, value) {
  const lines = readEnvFile().split('\n').filter((l) => l && !l.startsWith(name + '='));
  lines.push(`${name}=${value}`);
  fs.mkdirSync(path.dirname(ENV_FILE), { recursive: true });
  fs.writeFileSync(ENV_FILE, lines.join('\n') + '\n', { mode: 0o600 });
  fs.chmodSync(ENV_FILE, 0o600);
}
