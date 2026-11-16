// What Tovi's AI calls use and roughly cost, kept on this Mac (~/Kerf/usage.jsonl, one line per call, readable
// only by this user). Prices are Anthropic's list prices per million tokens (checked 2026-11-16); a cache write
// is billed at 1.25× input (5-minute cache). Models without a known price are counted but not costed.
// When Tovi offers its own AI (paid plans), the server keeps the authoritative numbers; this is the local view.
import fs from 'node:fs';
import path from 'node:path';
import { KERF_DIR } from './log.mjs';

// $ per 1M tokens: [input, output, cache read]
export const PRICES = {
  'claude-fable-5-1': [10, 50, 0.25],
  'claude-opus-5-5': [4, 20, 0.2],
  'claude-sonnet-5-5': [2, 10, 0.2],
  'claude-haiku-5-5': [0.1, 0.5, 0.01],
  'claude-opus-5': [5, 25, 0.5],
  'claude-sonnet-5': [2, 10, 0.2],
};
const FILE = () => path.join(KERF_DIR(), 'usage.jsonl');

export function costOf(model, u = {}) {
  const p = PRICES[String(model || '').replace(/-\d{8}$/, '')];
  if (!p) return null;
  const [inp, out, read] = p;
  return Math.round(((u.input || 0) * inp + (u.output || 0) * out + (u.cacheRead || 0) * read + (u.cacheWrite || 0) * inp * 1.25) / 1e6 * 1e6) / 1e6;
}

// kind: chat, diagnose, illustrate. usage: { input, output, cacheRead, cacheWrite }.
export function recordUsage({ kind, provider, model, usage = {} }) {
  const u = { input: usage.input || 0, output: usage.output || 0, cacheRead: usage.cacheRead || 0, cacheWrite: usage.cacheWrite || 0 };
  const line = { at: new Date().toISOString(), kind, provider, model, ...u, cost: costOf(model, u) };
  try {
    fs.mkdirSync(KERF_DIR(), { recursive: true });
    fs.appendFileSync(FILE(), JSON.stringify(line) + '\n', { mode: 0o600 });
  } catch {}
  return line;
}

// This month's totals (or another, "2026-11"), for Settings.
export function monthUsage(month = new Date().toISOString().slice(0, 7)) {
  const out = { month, requests: 0, input: 0, output: 0, cost: 0, uncosted: 0, byKind: {} };
  let text = '';
  try { text = fs.readFileSync(FILE(), 'utf8'); } catch { return out; }
  for (const l of text.split('\n')) {
    if (!l.startsWith('{')) continue;
    let e; try { e = JSON.parse(l); } catch { continue; }
    if (!String(e.at).startsWith(month)) continue;
    out.requests++; out.input += e.input + e.cacheRead + e.cacheWrite; out.output += e.output;
    if (e.cost == null) out.uncosted++; else out.cost += e.cost;
    const k = (out.byKind[e.kind] ||= { requests: 0, cost: 0 });
    k.requests++; k.cost += e.cost || 0;
  }
  out.cost = Math.round(out.cost * 100) / 100;
  for (const k of Object.values(out.byKind)) k.cost = Math.round(k.cost * 100) / 100;
  return out;
}
