// Tailwind CSS v4 reads its design scale from CSS, not a config file: Tailwind's own defaults (theme.css in the
// package) plus the app's `@theme { --color-brand: …; --radius-card: …; }` blocks, next to `@import "tailwindcss"`.
// This turns that into the same shape Tovi uses for v3 (see buildTheme in tailwind.mjs), so every editing feature
// works the same. Differences from v3 that matter here:
//   - spacing is one base unit (--spacing, 0.25rem) times any number: p-4, p-4.5, p-13 are all valid
//   - shadows and radii were renamed (shadow-sm in v3 is shadow-xs in v4); the names come from the theme itself
//   - gradients are bg-linear-to-*; colours are often oklch()
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

// The installed Tailwind major version for this app (nearest node_modules), else the one package.json asks for.
export function tailwindMajor(webRoot) {
  for (let d = webRoot; d; d = path.dirname(d) === d ? null : path.dirname(d)) {
    try { return +JSON.parse(fs.readFileSync(path.join(d, 'node_modules', 'tailwindcss', 'package.json'), 'utf8')).version.split('.')[0]; } catch {}
  }
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(webRoot, 'package.json'), 'utf8'));
    const v = { ...pkg.dependencies, ...pkg.devDependencies }.tailwindcss;
    return v ? +(String(v).match(/\d+/) || [0])[0] : null;
  } catch { return null; }
}

// The app's CSS files (same rules as sources.mjs, kept local to avoid an import cycle).
function cssFiles(webRoot) {
  const out = [];
  const walk = (d, depth) => {
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (e.name.startsWith('.') || ['node_modules', 'dist', 'build', 'out', 'public'].includes(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory() && depth < 6) walk(p, depth + 1);
      else if (/\.(css|pcss|postcss)$/.test(e.name)) out.push(p);
    }
  };
  walk(webRoot, 0);
  return out;
}
const IMPORTS_TW = /@import\s+(url\()?\s*["']tailwindcss(\/[\w.-]+)?["']/;
// The stylesheet that loads Tailwind (where new theme values go), or null.
export function mainCss(webRoot) {
  const files = cssFiles(webRoot).filter((f) => IMPORTS_TW.test(fs.readFileSync(f, 'utf8')));
  return files.sort((a, b) => a.length - b.length)[0] || null;
}

// Every custom property in a stylesheet with the block it sits in: [{ name, value, block }]. Values can span lines.
export function cssVars(code) {
  const out = [];
  const stack = [];
  let last = 0;
  code = code.replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length));
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (ch === '{') { stack.push(code.slice(last, i).trim()); last = i + 1; }
    else if (ch === '}') { const stmt = code.slice(last, i); push(stmt); stack.pop(); last = i + 1; }
    else if (ch === ';') { push(code.slice(last, i)); last = i + 1; }
  }
  function push(stmt) {
    const m = stmt.trim().match(/^(--[\w*-]+)\s*:\s*([\s\S]*)$/);
    if (m) out.push({ name: m[1], value: m[2].trim().replace(/\s+/g, ' '), block: stack.join(' ') });
  }
  return out;
}

const remPx = (v) => { const s = String(v).trim(); let m; if ((m = s.match(/^(-?[\d.]+)rem$/))) return +m[1] * 16; if ((m = s.match(/^(-?[\d.]+)px$/))) return +m[1]; if (s === '0') return 0; return null; };

// Tailwind's defaults merged with the app's own @theme values, and every other variable (for var() lookups).
export function readTheme4(webRoot) {
  const req = createRequire(path.join(webRoot, 'package.json'));
  let defaults = [];
  try { defaults = cssVars(fs.readFileSync(path.join(path.dirname(req.resolve('tailwindcss/package.json')), 'theme.css'), 'utf8')); } catch {}
  const theme = new Map();
  for (const d of defaults) if (/^@theme/.test(d.block)) theme.set(d.name, d.value);
  const others = new Map();
  for (const f of cssFiles(webRoot)) {
    for (const d of cssVars(fs.readFileSync(f, 'utf8'))) {
      if (!/^@theme/.test(d.block)) { if (!others.has(d.name) || !/dark/.test(d.block)) others.set(d.name, d.value); continue; }
      // "--color-*: initial" removes Tailwind's colours; "--*: initial" removes every default.
      if (/^--([\w-]*)\*$/.test(d.name) && d.value === 'initial') {
        const prefix = d.name.slice(0, -1);
        for (const k of [...theme.keys()]) if (k.startsWith(prefix)) theme.delete(k);
        continue;
      }
      theme.set(d.name, d.value);
    }
  }
  // var(--x) and simple calc(a ± b) in px/rem, as far as they can be worked out. The app's own :root wins over
  // Tovi's copy of the theme, as it does in the browser.
  const resolve = (v, depth = 0) => {
    let s = String(v);
    if (depth > 6) return s;
    s = s.replace(/var\((--[\w-]+)(?:\s*,\s*([^()]*))?\)/g, (m, n, fb) => { const r = others.get(n) ?? theme.get(n); return r != null ? resolve(r, depth + 1) : fb ?? m; });
    s = s.replace(/calc\(\s*([\d.]+(?:px|rem))\s*([+-])\s*([\d.]+(?:px|rem))\s*\)/g, (m, a, op, b) => { const x = remPx(a), y = remPx(b); return x == null || y == null ? m : `${op === '+' ? x + y : x - y}px`; });
    return s;
  };
  return { theme, others, resolve };
}

// v3-shaped theme for buildTheme().
export function theme4ToConfig(webRoot) {
  const { theme, resolve } = readTheme4(webRoot);
  const group = (prefix, { skip = /--/ } = {}) => {
    const out = {};
    for (const [k, v] of theme) {
      if (!k.startsWith(prefix)) continue;
      const key = k.slice(prefix.length);
      if (!key || skip.test(key)) continue; // --text-xs--line-height and friends
      out[key] = resolve(v);
    }
    return out;
  };
  const base = remPx(resolve(theme.get('--spacing') || '0.25rem')) ?? 4;
  const spacing = { 0: '0px', px: '1px' };
  for (let n = 0.5; n <= 96; n += 0.5) spacing[String(n)] = `${Math.round(n * base * 100) / 100}px`; // p-4.5 is as valid as p-4
  // Colours keep a var() link to where they're defined, so the colour panel edits them in place.
  const colors = { inherit: 'inherit', current: 'currentColor', transparent: 'transparent' };
  for (const [k, v] of theme) {
    if (!k.startsWith('--color-') || k.includes('*')) continue;
    const name = k.slice(8);
    const ref = String(v).match(/^var\((--[\w-]+)\)$/);
    colors[name] = ref ? `var(${ref[1]})` : `var(${k})`;
  }
  const lineHeight = { none: '1', ...group('--leading-') };
  for (const n of [3, 4, 5, 6, 7, 8, 9, 10]) lineHeight[n] = `${n * base}px`;
  const fontFamily = {};
  for (const [k, v] of Object.entries(group('--font-'))) if (!k.startsWith('weight-')) fontFamily[k] = [resolve(v)];
  return {
    spacing,
    borderRadius: { none: '0px', ...group('--radius-'), full: '9999px' },
    fontSize: group('--text-'),
    lineHeight,
    fontWeight: group('--font-weight-'),
    letterSpacing: group('--tracking-'),
    opacity: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [i * 5, String(i * 5 / 100)])),
    borderWidth: { DEFAULT: '1px', 0: '0px', 2: '2px', 4: '4px', 8: '8px' },
    boxShadow: { ...group('--shadow-'), none: 'none' },
    colors,
    fontFamily,
    screens: group('--breakpoint-'),
    backgroundImage: {}, // v4 gradients: bg-linear-to-*
  };
}
