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
