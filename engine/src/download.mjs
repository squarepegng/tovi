// Download code: the whole project as a .zip, with every edit made in Tovi, for people who aren't on GitHub (or
// just want the files). Same files a developer would get by cloning: what git tracks plus new files, minus what the
// project ignores (installed packages, build output, Tovi's own .kerf history). Secrets (.env files) never go in.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { KerfError } from './edit.mjs';

// Never in a download, git or not.
const SKIP_DIRS = new Set(['node_modules', '.git', '.kerf', 'dist', 'build', '.next', '.turbo', '.vercel', '.cache', 'coverage', '.DS_Store']);
const isSecret = (f) => { const b = path.basename(f); return /^\.env(\..+)?$/.test(b) && !/\.(example|sample|template)$/.test(b); };
const skipped = (f) => f.split('/').some((p) => SKIP_DIRS.has(p)) || isSecret(f);

function walk(root, dir = '', out = []) {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (SKIP_DIRS.has(e.name)) continue;
    if (e.isDirectory()) walk(root, rel, out);
    else if (e.isFile() && !isSecret(rel)) out.push(rel);
  }
  return out;
}

// The folder to pack (the git repository, or the app folder when there's no git) and the files in it.
export function downloadList(webRoot) {
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: webRoot, encoding: 'utf8' });
  if (top.status === 0 && top.stdout.trim()) {
    const root = top.stdout.trim();
    const ls = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (ls.status === 0) {
      const files = [...new Set(ls.stdout.split('\0').filter(Boolean))].filter((f) => !skipped(f) && fs.existsSync(path.join(root, f)) && fs.statSync(path.join(root, f)).isFile());
      return { root, name: path.basename(root), files };
    }
  }
  return { root: webRoot, name: path.basename(webRoot), files: walk(webRoot) };
}

// Streams the .zip into an HTTP response. Uses the Mac's own zip tool.
export function sendZip(webRoot, res) {
  const { root, name, files } = downloadList(webRoot);
  if (!files.length) throw new KerfError('There are no files to download in this project.');
  const safe = name.replace(/[^\w.-]+/g, '-') || 'project';
  const zip = spawn('zip', ['-q', '-X', '-@', '-'], { cwd: root });
  zip.on('error', () => { if (!res.headersSent) { res.statusCode = 500; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ error: 'Tovi couldn’t make the .zip on this computer.' })); } });
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${safe}.zip"`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Tovi-Files', String(files.length));
  zip.stdout.pipe(res);
  zip.stdin.end(files.join('\n') + '\n');
}
