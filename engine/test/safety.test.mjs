// Safety: who may use Tovi's local servers, where Tovi may write, crash-safe history, and hand offs that only
// ever contain Tovi's own changes. Everything runs in throwaway folders in the system temp directory.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { checkRequest, readJson } from '../src/guard.mjs';
import { insideApp, PROTECTED } from '../src/paths.mjs';
import { createEditor, KerfError } from '../src/edit.mjs';
import { packageManager } from '../src/project.mjs';
import { createSession } from '../src/session.mjs';

const tmp = (name) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `tovi-${name}-`)));
const req = (method, headers) => ({ method, headers: { host: 'localhost:5173', ...headers } });
const JSON_POST = { 'content-type': 'application/json' };

/* ---------- local API guard ---------- */

test('guard: the editor’s own requests and tools on this Mac are allowed', () => {
  assert.equal(checkRequest(req('POST', { ...JSON_POST, origin: 'http://localhost:5173', 'sec-fetch-site': 'same-origin' })), null);
  assert.equal(checkRequest(req('POST', JSON_POST)), null); // curl, scripts: no Origin
  assert.equal(checkRequest(req('GET', { 'sec-fetch-site': 'same-origin' })), null);
  assert.equal(checkRequest(req('GET', { host: '127.0.0.1:4100' })), null);
  assert.equal(checkRequest(req('GET', { host: '[::1]:4100' })), null);
  // Following a link to the editor from another site only opens the page.
  assert.equal(checkRequest(req('GET', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' })), null);
});

test('guard: other websites, plain form posts and foreign Host names are refused', () => {
  assert.ok(checkRequest(req('POST', { ...JSON_POST, origin: 'https://evil.example' })));
  assert.ok(checkRequest(req('POST', { 'content-type': 'text/plain', origin: 'https://evil.example' })));
  assert.ok(checkRequest(req('POST', { 'content-type': 'text/plain' }))); // a form post, even without Origin
  assert.ok(checkRequest(req('POST', { ...JSON_POST, origin: 'null' }))); // sandboxed frames
  assert.ok(checkRequest(req('POST', { ...JSON_POST, origin: 'http://localhost:3000' }))); // another local app
  assert.ok(checkRequest(req('GET', { host: 'evil.example' }))); // DNS rebinding
  assert.ok(checkRequest(req('GET', { host: 'localhost.evil.example:5173' })));
  assert.ok(checkRequest(req('GET', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' }))); // <img>, <script>
  assert.ok(checkRequest(req('POST', { ...JSON_POST, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' })));
});

test('guard: bad or oversized bodies become 400 / 413 errors instead of crashing', async () => {
  const body = (s) => Readable.from([Buffer.from(s)]);
  assert.deepEqual(await readJson(body('{"a":1}')), { a: 1 });
  assert.deepEqual(await readJson(body('')), {});
  await assert.rejects(readJson(body('not json')), (e) => e.status === 400);
  await assert.rejects(readJson(body('x'.repeat(2000)), 1000), (e) => e.status === 413);
});

/* ---------- where Tovi may write ---------- */

test('paths: links that lead outside the app never count as the app’s own files', () => {
  const app = tmp('app'), outside = tmp('outside');
  fs.mkdirSync(path.join(app, 'src'));
  fs.writeFileSync(path.join(outside, 'secret.css'), 'a{}');
  fs.writeFileSync(path.join(app, 'src', 'own.css'), 'a{}');
  fs.symlinkSync(path.join(outside, 'secret.css'), path.join(app, 'src', 'link.css'));
  assert.equal(insideApp(path.join(app, 'src', 'own.css'), app), true);
  assert.equal(insideApp(path.join(app, 'src', 'link.css'), app), false);
  assert.equal(insideApp(path.join(app, 'node_modules', 'x', 'a.js'), app), false);
  assert.equal(insideApp(path.join(app, '..', 'x.js'), app), false);
});

test('paths: setup files that run as programs or hold secrets are protected', () => {
  for (const f of ['vite.config.ts', 'apps/web/tailwind.config.js', 'next.config.mjs', 'postcss.config.cjs', '.env', '.env.local', 'package.json', 'pnpm-lock.yaml', 'tsconfig.json', 'src/middleware.ts']) assert.ok(PROTECTED.test(f), f);
  for (const f of ['src/App.tsx', 'src/index.css', 'src/lib/styles.js', 'src/config/theme.ts']) assert.ok(!PROTECTED.test(f), f);
});

test('code edits: never config files, never through links, only one exact match', () => {
  const app = tmp('code'), outside = tmp('outside2');
  fs.mkdirSync(path.join(app, 'src'));
  fs.writeFileSync(path.join(app, 'vite.config.js'), 'export default {};\n');
  fs.writeFileSync(path.join(app, 'src', 'a.css'), '.a{color:red}\n');
  fs.writeFileSync(path.join(outside, 'rc'), 'PATH=x\n');
  fs.symlinkSync(path.join(outside, 'rc'), path.join(app, 'src', 'b.css'));
  const ed = createEditor(app, () => null, null);
  assert.throws(() => ed.code('vite.config.js', 'export default', 'console.log(1);export default'), (e) => e instanceof KerfError && /setup file/.test(e.message));
  assert.throws(() => ed.code('src/b.css', 'PATH=x', 'PATH=y'), KerfError);
  assert.equal(fs.readFileSync(path.join(outside, 'rc'), 'utf8'), 'PATH=x\n');
  assert.throws(() => ed.code('../outside/rc', 'a', 'b'), KerfError);
  const r = ed.code('src/a.css', 'color:red', 'color:blue');
  assert.equal(r.changed, true);
  assert.equal(fs.readFileSync(path.join(app, 'src', 'a.css'), 'utf8'), '.a{color:blue}\n');
});

test('installs: the project can pin a package manager version, but not choose what npx runs', () => {
  const dir = tmp('pm');
  const pm = (pkg, lock) => { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg)); if (lock) fs.writeFileSync(path.join(dir, lock), ''); return packageManager(dir).args.join(' '); };
  assert.equal(pm({ packageManager: 'pnpm@9.12.0+sha512.abc' }), '-y pnpm@9.12.0 install');
  assert.equal(pm({ packageManager: 'pnpm@npm:evil-package' }), '-y pnpm@9 install');
  assert.equal(pm({ packageManager: 'pnpm@latest' }, 'pnpm-lock.yaml'), '-y pnpm@9 install');
  assert.equal(pm({}, 'yarn.lock'), '-y yarn@1 install');
  assert.equal(pm({}, 'package-lock.json'), 'ci');
  assert.equal(pm({}), 'install');
});

/* ---------- crash-safe history ---------- */

const fakeEditor = () => ({ history: [], undo() {} });
const entry = (file, before, after) => ({ file, rel: path.basename(file), before, after, loc: `${path.basename(file)}:1:1`, change: {}, summary: { added: [], removed: [], changes: [], labels: [] }, page: '/', at: Date.now() });

test('history: saves are atomic, private to this user, and keep the previous save as a backup', () => {
  const app = tmp('save');
  const ed = fakeEditor();
  const s = createSession(app, ed);
  ed.history.push(entry(path.join(app, 'a.jsx'), 'a', 'b'));
  assert.equal(s.save(), true);
  ed.history.push(entry(path.join(app, 'a.jsx'), 'b', 'c'));
  assert.equal(s.save(), true);
  const file = path.join(app, '.kerf', 'session.json');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).history.length, 2);
  assert.equal(JSON.parse(fs.readFileSync(file + '.bak', 'utf8')).history.length, 1);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.join(app, '.kerf')).filter((f) => f.includes('.tmp-')), []);
});

test('history: a file cut short by a crash is kept aside and the backup is loaded, never overwritten with nothing', () => {
  const app = tmp('crash');
  fs.writeFileSync(path.join(app, 'a.jsx'), 'b');
  fs.mkdirSync(path.join(app, '.kerf'));
  const good = { v: 1, history: [entry(path.join(app, 'a.jsx'), 'a', 'b')], versions: [] };
  fs.writeFileSync(path.join(app, '.kerf', 'session.json.bak'), JSON.stringify(good));
  fs.writeFileSync(path.join(app, '.kerf', 'session.json'), JSON.stringify(good).slice(0, 40));
  const ed = fakeEditor();
  const s = createSession(app, ed);
  assert.equal(ed.history.length, 1);
  assert.match(s.loadProblem(), /damaged/);
  assert.equal(fs.readdirSync(path.join(app, '.kerf')).filter((f) => f.startsWith('session.damaged-')).length, 1);
});

test('history: damaged with no backup starts fresh but keeps the damaged file for recovery', () => {
  const app = tmp('crash2');
  fs.mkdirSync(path.join(app, '.kerf'));
  fs.writeFileSync(path.join(app, '.kerf', 'session.json'), '{"v":1,"history":[{"file":"x"');
  const s = createSession(app, fakeEditor());
  assert.match(s.loadProblem(), /no backup/);
  const aside = fs.readdirSync(path.join(app, '.kerf')).find((f) => f.startsWith('session.damaged-'));
  assert.equal(fs.readFileSync(path.join(app, '.kerf', aside), 'utf8'), '{"v":1,"history":[{"file":"x"');
});

test('history: entries for deleted files are kept so versions still line up; files changed mid hand off are put back', () => {
  const app = tmp('pending');
  const a = path.join(app, 'a.jsx'), gone = path.join(app, 'gone.jsx');
  fs.writeFileSync(a, 'old version shown for a picture');
  fs.mkdirSync(path.join(app, '.kerf'));
  fs.writeFileSync(path.join(app, '.kerf', 'session.json'), JSON.stringify({ v: 1, history: [entry(gone, 'x', 'y'), entry(a, 'a', 'b')], versions: [{ n: 1, from: 0, to: 2 }], pending: [[a, 'b']] }));
  const ed = fakeEditor();
  const s = createSession(app, ed);
  assert.equal(ed.history.length, 2);
  assert.equal(s.list().versions.length, 1);
  assert.equal(fs.readFileSync(a, 'utf8'), 'b');
  assert.equal(JSON.parse(fs.readFileSync(path.join(app, '.kerf', 'session.json'), 'utf8')).pending, null);
});

test('undo explains a file that was deleted outside Tovi', () => {
  const app = tmp('undo');
  fs.mkdirSync(path.join(app, 'src'));
  fs.writeFileSync(path.join(app, 'src', 'a.css'), '.a{color:red}\n');
  const ed = createEditor(app, () => null, null);
  ed.code('src/a.css', 'red', 'blue');
  fs.rmSync(path.join(app, 'src', 'a.css'));
  assert.throws(() => ed.undo(), /moved or deleted/);
});

/* ---------- hand off: only Tovi's changes ---------- */

function repoWithRemote() {
  const root = tmp('repo'), remote = tmp('remote');
  const g = (...a) => { const r = spawnSync('git', a, { cwd: root, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  spawnSync('git', ['init', '-q', '--bare', remote]);
  g('init', '-q', '-b', 'main');
  g('config', 'user.email', 't@example.com'); g('config', 'user.name', 'Test');
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"x"}');
  fs.writeFileSync(path.join(root, 'Hero.jsx'), 'export const Hero = () => (\n  <section className="py-16">\n    <h1 className="text-4xl">Title</h1>\n    <p>Designed in Copenhagen</p>\n  </section>\n);\n');
  g('add', '.'); g('commit', '-q', '-m', 'init');
  g('remote', 'add', 'origin', remote);
  g('push', '-q', 'origin', 'main');
  return { root, g };
}
// Hand offs in tests never reach GitHub: gh is hidden and the remote is a local folder.
const noGh = () => { const p = process.env.PATH; process.env.PATH = '/usr/bin:/bin'; return () => { process.env.PATH = p; }; };

test('hand off commits only Tovi’s change; a developer’s unsaved work in the same file stays out of the PR', async () => {
  const { root, g } = repoWithRemote();
  const file = path.join(root, 'Hero.jsx');
  // A developer is mid-change in the same file…
  const dev = fs.readFileSync(file, 'utf8').replace('Designed in Copenhagen', 'DEV-WIP Designed in Copenhagen');
  fs.writeFileSync(file, dev);
  // …and Tovi changes the heading's size.
  const tovi = dev.replace('text-4xl', 'text-5xl');
  fs.writeFileSync(file, tovi);
  const ed = fakeEditor();
  ed.history.push(entry(file, dev, tovi));
  const s = createSession(root, ed);
  const restore = noGh();
  try {
    const r = await s.pullRequest({ title: 'Bigger title' });
    assert.match(r.branch, /^kerf\/bigger-title-/);
    assert.equal(r.base, 'main');
  } finally { restore(); }
  const committed = g('show', 'HEAD:Hero.jsx');
  assert.match(committed, /text-5xl/);
  assert.doesNotMatch(committed, /DEV-WIP/);
  assert.match(fs.readFileSync(file, 'utf8'), /DEV-WIP/); // still in the working copy
  assert.equal(g('diff', '--name-only'), 'Hero.jsx'); // and still uncommitted
  assert.equal(g('diff', '--cached', '--name-only'), ''); // nothing half-staged left behind
  assert.equal(g('rev-parse', 'main'), g('rev-parse', 'origin/main')); // main untouched
});

test('hand off leaves out a developer’s change made between two Tovi edits', async () => {
  const { root, g } = repoWithRemote();
  const file = path.join(root, 'Hero.jsx');
  const v0 = fs.readFileSync(file, 'utf8');
  const v1 = v0.replace('py-16', 'py-20'); // Tovi
  const v2 = v1.replace('Designed in Copenhagen', 'DEV-WIP Designed in Copenhagen'); // developer
  const v3 = v2.replace('text-4xl', 'text-5xl'); // Tovi again, on top of the developer's line
  fs.writeFileSync(file, v3);
  const ed = fakeEditor();
  ed.history.push(entry(file, v0, v1), entry(file, v2, v3));
  const restore = noGh();
  try { await createSession(root, ed).pullRequest({ title: 'Two edits' }); } finally { restore(); }
  const committed = g('show', 'HEAD:Hero.jsx');
  assert.match(committed, /py-20/);
  assert.match(committed, /text-5xl/);
  assert.doesNotMatch(committed, /DEV-WIP/);
  assert.match(fs.readFileSync(file, 'utf8'), /DEV-WIP.*\n|DEV-WIP/);
});

test('hand off stops, plainly, when someone else changed the same lines', async () => {
  const { root } = repoWithRemote();
  const file = path.join(root, 'Hero.jsx');
  const dev = fs.readFileSync(file, 'utf8').replace('text-4xl">Title', 'text-4xl">Welcome');
  fs.writeFileSync(file, dev);
  const tovi = dev.replace('text-4xl">Welcome', 'text-5xl">Welcome');
  fs.writeFileSync(file, tovi);
  const ed = fakeEditor();
  ed.history.push(entry(file, dev, tovi));
  // The developer then commits a different change to the same line.
  const s = createSession(root, ed);
  const restore = noGh();
  try {
    spawnSync('git', ['stash', '-q'], { cwd: root });
    const theirs = fs.readFileSync(file, 'utf8').replace('text-4xl">Title', 'text-3xl">Hello');
    fs.writeFileSync(file, theirs);
    spawnSync('git', ['commit', '-qam', 'dev'], { cwd: root });
    fs.writeFileSync(file, tovi);
    await assert.rejects(s.pullRequest({ title: 'x' }), (e) => e instanceof KerfError && /same lines/.test(e.message));
  } finally { restore(); }
});

test('hand off refuses a copy that isn’t on a branch', async () => {
  const { root, g } = repoWithRemote();
  g('checkout', '-q', '--detach');
  const file = path.join(root, 'Hero.jsx');
  const before = fs.readFileSync(file, 'utf8'), after = before.replace('py-16', 'py-20');
  fs.writeFileSync(file, after);
  const ed = fakeEditor();
  ed.history.push(entry(file, before, after));
  const restore = noGh();
  try { await assert.rejects(createSession(root, ed).pullRequest({ title: 'x' }), /isn’t on a branch/); } finally { restore(); }
});
