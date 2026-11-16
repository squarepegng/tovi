// P1: Tailwind v4, oklch colours, the error log (IDs and redaction), problem reports, and opening projects
// (monorepo app choice, unsupported apps explained). Throwaway folders only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadTheme, applyOps } from '../src/tailwind.mjs';
import { tailwindMajor, mainCss, cssVars } from '../src/tailwind4.mjs';
import { listTokens, tokenEdit, valueToHex, hexToValue } from '../src/tokens.mjs';
import { cssWithFont, htmlWithFont } from '../src/fonts.mjs';
import { redact, newErrorId, buildReport } from '../src/log.mjs';
import { appProblem, findApps, openProject } from '../src/project.mjs';

const tmp = (name) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `tovi-${name}-`)));
const write = (root, files) => { for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), c); } return root; };

// A v4 app with a trimmed copy of Tailwind's own theme.css (same format as the real one).
const THEME_CSS = `@theme default {
  --font-sans:
    ui-sans-serif, system-ui, sans-serif;
  --color-red-500: oklch(63.7% 0.237 25.331);
  --color-gray-500: oklch(55.1% 0.027 264.364);
  --color-white: #fff;
  --spacing: 0.25rem;
  --breakpoint-sm: 40rem;
  --breakpoint-md: 48rem;
  --text-sm: 0.875rem;
  --text-sm--line-height: calc(1.25 / 0.875);
  --text-base: 1rem;
  --text-3xl: 1.875rem;
  --text-4xl: 2.25rem;
  --font-weight-medium: 500;
  --font-weight-semibold: 600;
  --tracking-tight: -0.025em;
  --leading-tight: 1.25;
  --radius-xs: 0.125rem;
  --radius-sm: 0.25rem;
  --radius-md: 0.375rem;
  --radius-lg: 0.5rem;
  --radius-xl: 0.75rem;
  --shadow-xs: 0 1px 2px 0 rgb(0 0 0 / 0.05);
  --shadow-sm: 0 1px 3px 0 rgb(0 0 0 / 0.1);
  --shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1);
}`;
function v4App() {
  return write(tmp('v4'), {
    'package.json': JSON.stringify({ name: 'v4', dependencies: { react: '19' }, devDependencies: { vite: '6', tailwindcss: '^4.1.0' } }),
    'node_modules/tailwindcss/package.json': JSON.stringify({ name: 'tailwindcss', version: '4.1.3' }),
    'node_modules/tailwindcss/theme.css': THEME_CSS,
    'src/index.css': `@import "tailwindcss";\n\n@theme {\n  --color-brand: #c2508a;\n  --font-display: "DM Serif Display", serif;\n}\n\n:root {\n  --primary: oklch(0.205 0 0);\n  --radius: 0.625rem;\n}\n.dark {\n  --primary: oklch(0.922 0 0);\n}\n\n@theme inline {\n  --color-primary: var(--primary);\n  --radius-lg: var(--radius);\n  --radius-md: calc(var(--radius) - 2px);\n}\n`,
  });
}

test('tailwind v4: the theme comes from Tailwind’s defaults plus the app’s @theme blocks', async () => {
  const app = v4App();
  assert.equal(tailwindMajor(app), 4);
  assert.equal(mainCss(app), path.join(app, 'src', 'index.css'));
  const th = await loadTheme(app);
  assert.equal(th.version, 4);
  assert.equal(th.gradientPrefix, 'bg-linear-to-');
  assert.equal(th.spacing[18], '4.5'); // any multiple of the spacing unit is valid in v4
  assert.equal(th.fontSize[14], 'sm');
  assert.equal(th.radius[10], 'lg'); // shadcn: --radius-lg: var(--radius) with --radius in :root
  assert.equal(th.radius[8], 'md'); // calc(var(--radius) - 2px)
  assert.deepEqual(th.shadow.filter((x) => x !== 'none'), ['xs', 'sm', 'md']);
  assert.equal(th.fonts.display, 'DM Serif Display');
  assert.ok('brand' in th.colors && 'primary' in th.colors && 'red-500' in th.colors);
  assert.deepEqual(th.screens.map((x) => [x.name, x.min]), [['sm', 640], ['md', 768]]);
});

test('tailwind v4: "--color-*: initial" removes Tailwind’s palette', async () => {
  const app = v4App();
  fs.appendFileSync(path.join(app, 'src', 'index.css'), '\n@theme {\n  --color-*: initial;\n  --color-ink: #111;\n}\n');
  const th = await loadTheme(app);
  assert.ok(!('red-500' in th.colors));
  assert.ok('ink' in th.colors);
});

test('tailwind v4: edits use the app’s own v4 names', async () => {
  const th = await loadTheme(v4App());
  const ops = (list, o) => applyOps(list.split(' '), o, th).classes.join(' ');
  assert.equal(ops('p-6', [{ prop: 'padY', value: 18 }, { prop: 'padX', value: 24 }]), 'px-6 py-4.5');
  assert.equal(ops('rounded-xl', [{ prop: 'radius', value: 10 }]), 'rounded-lg');
  assert.equal(ops('shadow-sm', [{ prop: 'shadow', value: 'md' }]), 'shadow-md');
  assert.equal(ops('text-gray-500', [{ prop: 'color', value: 'brand' }]), 'text-brand');
  assert.equal(ops('flex', [{ prop: 'gradient', value: 'r brand primary' }]), 'flex bg-linear-to-r from-brand to-primary');
});

test('tailwind v4: colour tokens, including oklch light/dark values, are read and written in place', async () => {
  const app = v4App();
  const th = await loadTheme(app);
  const toks = listTokens(app, th);
  const brand = toks.find((t) => t.name === 'brand'), primary = toks.find((t) => t.name === 'primary');
  assert.deepEqual(brand.values, [{ theme: 'light', hex: '#C2508A' }]);
  assert.deepEqual(primary.values.map((v) => v.theme), ['light', 'dark']);
  const files = tokenEdit(app, th, 'primary', '#C2508A', 'dark');
  const css = [...files.values()][0];
  assert.match(css, /\.dark \{\n  --primary: oklch\(0\.596 0\.158 351\.31\d\);/);
  assert.match(css, /:root \{\n  --primary: oklch\(0\.205 0 0\);/); // light untouched
});

test('oklch converts to hex and back in the same format', () => {
  assert.equal(valueToHex('oklch(1 0 0)'), '#FFFFFF');
  assert.equal(valueToHex('oklch(63.7% 0.237 25.331)'), '#FB2C36'); // Tailwind v4 red-500
  assert.equal(valueToHex(hexToValue('#2B66D9', 'oklch(0.5 0.1 200)')), '#2B66D9');
  assert.match(hexToValue('#FFFFFF', 'oklch(50% 0.1 20 / 80%)'), /^oklch\(100% 0 0 \/ 80%\)$/);
});

test('fonts: v4 adds a --font- variable to the @theme block; one-line index.html still gets the link', () => {
  const css = cssWithFont('@import "tailwindcss";\n\n@theme {\n  --color-brand: #c2508a;\n}\n', 'inter', 'Inter', 'sans-serif');
  assert.match(css, /@theme \{\n  --color-brand: #c2508a;\n  --font-inter: "Inter", sans-serif;\n\}/);
  assert.match(cssWithFont('@import "tailwindcss";\n.a{}\n', 'inter', 'Inter', 'sans-serif'), /@import "tailwindcss";\n\n@theme \{\n  --font-inter: "Inter", sans-serif;\n\}\n\.a\{\}/);
  assert.match(htmlWithFont('<html><head><title>x</title></head><body></body></html>', 'Inter:wght@400;700'), /family=Inter:wght@400;700&display=swap" rel="stylesheet" \/><\/head>/);
});

test('css variables: multi-line values and the block they sit in', () => {
  const v = cssVars('@theme default {\n  --font-sans:\n    a, b;\n}\n:root { --x: 1px }\n');
  assert.deepEqual(v.map((d) => [d.name, d.value, d.block]), [['--font-sans', 'a, b', '@theme default'], ['--x', '1px', ':root']]);
});

test('compatibility: v4 apps open; unsupported ones get a plain reason', () => {
  const app = v4App();
  assert.equal(appProblem(app), null);
  fs.rmSync(path.join(app, 'src', 'index.css'));
  assert.match(appProblem(app), /@import "tailwindcss"/);
  const cra = write(tmp('cra'), { 'package.json': JSON.stringify({ dependencies: { react: '18', 'react-scripts': '5' } }) });
  assert.match(appProblem(cra), /Create React App/);
});

/* ---------- log and reports ---------- */

test('log: error IDs are short and unambiguous; secrets never survive redaction', () => {
  assert.match(newErrorId(), /^TV-[A-HJ-KM-NP-Z2-9]{6}$/);
  const s = redact('key sk-ant-api03-abcdefghijklmnopqrstuv and ghp_abcdefghijklmnopqrstuvwxyz123 in https://bob:hunter2@github.com/x and AIzaSyAbcdefghijklmnopqrstuvwx Bearer abc.def.ghijklmnop');
  for (const bad of ['sk-ant-api03', 'ghp_', 'hunter2', 'AIza', 'abc.def']) assert.ok(!s.includes(bad), bad);
  assert.match(s, /https:\/\/\[hidden\]@github\.com/);
});

test('report: versions and recent errors only, never code, keys or file paths outside ~', () => {
  const r = buildReport({ note: 'it broke with sk-ant-api03-zzzzzzzzzzzzzzzzzzzzzz', context: { framework: 'vite', secretStuff: 'x', page: '/settings' } });
  assert.ok(r.tovi && r.os && r.node);
  assert.ok(!JSON.stringify(r).includes('sk-ant-api03'));
  assert.deepEqual(Object.keys(r.context).sort(), ['framework', 'page']);
});

/* ---------- opening projects ---------- */

test('open: a repository with several apps asks which one, listing why others can’t open', async () => {
  const root = tmp('mono');
  const nf = (name) => ({ [`apps/${name}/package.json`]: JSON.stringify({ name, dependencies: { react: '18' }, devDependencies: { vite: '5', tailwindcss: '3' } }), [`apps/${name}/tailwind.config.js`]: 'export default {}' });
  write(root, { 'package.json': '{"name":"mono"}', 'node_modules/.keep': '', ...nf('web'), ...nf('admin'), 'apps/old/package.json': JSON.stringify({ name: 'old', dependencies: { react: '18', 'react-scripts': '5' } }) });
  assert.equal(findApps(root).length, 3);
  const job = await openProject(root);
  assert.equal(job.ask?.kind, 'app');
  assert.equal(job.error, null);
  assert.deepEqual(job.apps.filter((a) => !a.problem).map((a) => a.rel).sort(), ['apps/admin', 'apps/web']);
  assert.match(job.apps.find((a) => a.rel === 'apps/old').problem, /Create React App/);
});
