// Tovi's own log: what went wrong, where, with a short error ID people can quote ("TV-7K3Q9P").
// One JSON line per event in ~/Kerf/logs/tovi-YYYY-MM-DD.log (only this Mac user can read it), kept 14 days.
// Secrets never reach the log: API keys, GitHub tokens and passwords in links are replaced before writing,
// including the exact keys saved in Tovi's settings.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const KERF_DIR = () => path.join(os.homedir(), 'Kerf');
// TOVI_LOG_DIR moves the log elsewhere (the test run uses a throwaway folder, so its made-up failures never land
// in the real log).
const LOG_DIR = () => process.env.TOVI_LOG_DIR || path.join(KERF_DIR(), 'logs');
import { readEnvFile } from './env.mjs';
const VERSION = (() => { try { return JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../package.json'), 'utf8')).version; } catch { return '0.0.0'; } })();

const PATTERNS = [
  /sk-ant-[A-Za-z0-9_-]{10,}/g, // Anthropic
  /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/g, // OpenAI
  /\bAIza[0-9A-Za-z_-]{20,}/g, // Google
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, // GitHub tokens
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\b(Bearer|Client-ID|token)\s+[A-Za-z0-9._~+/=-]{12,}/gi,
  /(https?:\/\/)[^\s/:@]+:[^\s/@]+@/g, // https://user:password@host
];
// Values saved in engine/.env (whatever their format) are hidden too.
function savedSecrets() {
  try { return readEnvFile().split('\n').map((l) => l.split('=').slice(1).join('=').trim()).filter((v) => v.length >= 12); } catch { return []; }
}
export function redact(text) {
  let s = String(text ?? '');
  for (const v of savedSecrets()) s = s.split(v).join('[hidden]');
  for (const p of PATTERNS) s = s.replace(p, (m, a) => (a && /^https?:\/\//.test(a) ? `${a}[hidden]@` : a && /^(Bearer|Client-ID|token)$/i.test(a) ? `${a} [hidden]` : '[hidden]'));
  return s;
}

// TV- plus 6 letters/digits without look-alikes (no 0/O, 1/I/L).
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function newErrorId() {
  const b = crypto.randomBytes(6);
  return 'TV-' + [...b].map((x) => ALPHA[x % ALPHA.length]).join('');
}

let pruned = false;
function file(d = new Date()) { return path.join(LOG_DIR(), `tovi-${d.toISOString().slice(0, 10)}.log`); }
function write(entry) {
  try {
    fs.mkdirSync(LOG_DIR(), { recursive: true, mode: 0o700 });
    fs.appendFileSync(file(), redact(JSON.stringify(entry)) + '\n', { mode: 0o600 });
    if (!pruned) {
      pruned = true;
      const cutoff = Date.now() - 14 * 864e5;
      for (const f of fs.readdirSync(LOG_DIR())) { const p = path.join(LOG_DIR(), f); try { if (fs.statSync(p).mtimeMs < cutoff) fs.rmSync(p); } catch {} }
    }
  } catch {}
}

// area: setup, startup, edit, ai, build, github, pr, recovery, start-page, editor.
export function logEvent(area, message, extra = {}) {
  write({ at: new Date().toISOString(), level: 'info', area, message: String(message).slice(0, 2000), ...extra });
}
// Logs an error and returns its ID (to show the person). Expected, explained problems (KerfError) are logged
// as 'warn' so the founder can see which messages people actually hit.
export function logError(area, err, extra = {}) {
  const id = newErrorId();
  const expected = err?.name === 'KerfError' || err?.constructor?.name === 'KerfError' || !!err?.status;
  write({ at: new Date().toISOString(), level: expected ? 'warn' : 'error', id, area, message: String(err?.message || err).slice(0, 2000), stack: expected ? undefined : String(err?.stack || '').split('\n').slice(0, 8).join('\n'), version: VERSION, ...extra });
  if (!expected) console.error(`Tovi error ${id} (${area}):`, redact(err?.message || err));
  return id;
}

// The last n log lines (newest last), from today and the days before.
export function recentLog(n = 50) {
  try {
    const files = fs.readdirSync(LOG_DIR()).filter((f) => /^tovi-\d{4}-\d{2}-\d{2}\.log$/.test(f)).sort();
    const lines = [];
    for (let i = files.length - 1; i >= 0 && lines.length < n; i--) lines.unshift(...fs.readFileSync(path.join(LOG_DIR(), files[i]), 'utf8').trim().split('\n').filter(Boolean));
    return lines.slice(-n).map((l) => { try { return JSON.parse(l); } catch { return { message: l }; } });
  } catch { return []; }
}

// "Report a problem": what would be sent, built locally and shown to the person before anything leaves the Mac.
// Never contains source code, file contents, API keys, chat or screenshots: only versions, the kind of project,
// and the recent log (already redacted, with file paths shortened to the project's own names).
export function buildReport({ note = '', context = {} } = {}) {
  const home = os.homedir();
  const log = recentLog(50).map((e) => ({ at: e.at, level: e.level, id: e.id, area: e.area, message: redact(String(e.message || '')).split(home).join('~') }));
  return {
    tovi: VERSION,
    os: `${process.platform} ${os.release()} (${process.arch})`,
    node: process.versions.node,
    note: redact(String(note || '')).slice(0, 2000),
    context: Object.fromEntries(Object.entries(context || {}).filter(([k]) => ['framework', 'tailwind', 'page', 'area', 'errorId'].includes(k)).map(([k, v]) => [k, redact(String(v)).slice(0, 200)])),
    errors: log.filter((e) => e.level === 'error' || e.level === 'warn').slice(-15),
    log,
  };
}
// Save the report as a file in ~/Kerf/reports and return its path, plus a link that opens a pre-filled GitHub issue.
export function saveReport(report) {
  const dir = path.join(KERF_DIR(), 'reports');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const f = path.join(dir, `tovi-report-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(f, JSON.stringify(report, null, 2), { mode: 0o600 });
  const body = [`**What happened**\n\n${report.note || '_(describe what you were doing)_'}`, `**Tovi** ${report.tovi} · ${report.os} · Node ${report.node}`, report.context && Object.keys(report.context).length ? `**Context** ${Object.entries(report.context).map(([k, v]) => `${k}: ${v}`).join(' · ')}` : '', report.errors.length ? `**Recent errors**\n\n${report.errors.map((e) => `- ${e.id || ''} [${e.area}] ${e.message}`).join('\n')}` : ''].filter(Boolean).join('\n\n');
  const url = `https://github.com/squarepegng/tovi/issues/new?title=${encodeURIComponent(`Problem report${report.errors.at(-1)?.id ? ` ${report.errors.at(-1).id}` : ''}`)}&body=${encodeURIComponent(body.slice(0, 6000))}`;
  return { file: f, issueUrl: url };
}
