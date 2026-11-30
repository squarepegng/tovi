// Download code: which files go into the .zip. Throwaway folders only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { downloadList } from '../src/download.mjs';

const tmp = (name) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `tovi-${name}-`)));
const put = (root, f, s = 'x') => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), s); };
const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8' });

test('download takes the project’s files with every change, and leaves out packages, history and secrets', () => {
  const root = tmp('dl');
  put(root, 'package.json', '{}');
  put(root, 'src/App.jsx', 'old');
  put(root, '.gitignore', 'node_modules\ndist\n');
  put(root, '.env.example', 'KEY=');
  git(root, 'init', '-q'); git(root, 'add', '.'); git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'start');
  fs.appendFileSync(path.join(root, '.git/info/exclude'), '\n.kerf\n');
  put(root, 'src/App.jsx', 'edited in Tovi');
  put(root, 'public/kerf/photo.png', 'png');
  put(root, 'node_modules/react/index.js');
  put(root, 'dist/app.js');
  put(root, '.kerf/session.json', '{}');
  put(root, '.env', 'SECRET=1');
  put(root, '.env.local', 'SECRET=2');
  const { files, name } = downloadList(path.join(root, 'src'));
  assert.equal(name, path.basename(root));
  assert.deepEqual(files.sort(), ['.env.example', '.gitignore', 'package.json', 'public/kerf/photo.png', 'src/App.jsx']);
});

test('download works for a folder that isn’t a git repository', () => {
  const root = tmp('dl-plain');
  put(root, 'package.json', '{}');
  put(root, 'src/main.jsx');
  put(root, 'node_modules/x/index.js');
  put(root, '.kerf/session.json');
  put(root, '.env', 'SECRET=1');
  const { files, root: r } = downloadList(root);
  assert.equal(r, root);
  assert.deepEqual(files.sort(), ['package.json', 'src/main.jsx']);
});

// The page's own styles (nothing selected): read and written in the body rule, with undo.
import { createEditor, pageSource, PAGE_LOC } from '../src/edit.mjs';
import { buildTheme } from '../src/tailwind.mjs';

test('the page’s type and colour are edited in its body rule, and undo puts it back', () => {
  const root = tmp('page');
  put(root, 'package.json', '{}');
  put(root, 'src/index.css', '@tailwind base;\n@layer base {\n  body { @apply bg-white text-gray-900 font-sans; }\n}\n');
  assert.equal(pageSource(root).value, 'bg-white text-gray-900 font-sans');
  const theme = buildTheme({ fontSize: { base: ['1rem', {}], lg: ['1.125rem', {}] }, colors: { white: '#fff' }, fontFamily: { sans: [] } });
  const ed = createEditor(root, () => theme);
  assert.deepEqual(ed.describe(PAGE_LOC).classes, ['bg-white', 'text-gray-900', 'font-sans']);
  const r = ed.edit(PAGE_LOC, { ops: [{ prop: 'fontSize', value: 18 }] });
  assert.equal(r.changed, true);
  assert.match(fs.readFileSync(path.join(root, 'src/index.css'), 'utf8'), /body \{ @apply bg-white text-gray-900 font-sans text-lg; \}/);
  ed.undo();
  assert.match(fs.readFileSync(path.join(root, 'src/index.css'), 'utf8'), /body \{ @apply bg-white text-gray-900 font-sans; \}/);
});

test('a page without a body rule says plainly where its styles should go', () => {
  const root = tmp('page-none');
  put(root, 'package.json', '{}');
  put(root, 'src/index.css', '@tailwind base;\n');
  const ed = createEditor(root, () => ({}));
  assert.equal(ed.describe(PAGE_LOC).classKind, 'dynamic');
  assert.throws(() => ed.edit(PAGE_LOC, { ops: [{ prop: 'fontSize', value: 18 }] }), /body rule/);
});
