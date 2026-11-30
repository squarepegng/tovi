// Versions and shipping: group edits into versions, show the screen as it was
// before a version, restore, and send everything to GitHub as one pull request.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import { readPerson } from './person.mjs';
import { logError, logEvent } from './log.mjs';
import { KerfError } from './edit.mjs';
import { parseCode } from './ast.mjs';
import { chromePath, realShots } from './shots.mjs';
import { changedPages, contentBefore, pushShots, shotUrl, shotsMarkdown } from './prshots.mjs';

// Only what a comment needs, with sane sizes: anything else sent is dropped.
const str = (v, n) => String(v ?? '').slice(0, n);
const who = (a) => ({ name: str(a?.name || 'Someone', 60), login: a?.login ? str(a.login, 60) : null, avatar: typeof a?.avatar === 'string' && a.avatar.length < 500 && /^https:\/\//.test(a.avatar) ? a.avatar : null });
const msg = (m) => ({ id: str(m?.id, 40), author: who(m?.author), text: str(m?.text, 5000), at: Number(m?.at) || Date.now() });
export function cleanComments(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 500).filter((c) => c && String(c.text || '').trim() && Number.isFinite(+c.x) && Number.isFinite(+c.y))
    .map((c) => ({ ...msg(c), x: +c.x, y: +c.y, page: str(c.page || '/', 200), resolved: !!c.resolved, replies: (Array.isArray(c.replies) ? c.replies : []).slice(0, 200).filter((r) => String(r?.text || '').trim()).map(msg) }));
}

export function createSession(webRoot, editor) {
  const versions = []; // { n, at, from, to } — indices into editor.history
  let peek = null; // { n, current: Map(file → content) }
  let chat = { messages: [], notes: [] };
  // Comments are for people (notes are for Tovi): threads pinned to a spot on a page, each message with its author.
  let comments = [];
  // The project's design direction: a preset feel, a description and up to 3 reference images.
  let direction = null;
  // What has been handed off: how many history entries are in a pull request, and each kerf/ branch's base.
  let handoff = { sent: 0, bases: {} };

  /* ---------- kept on disk, so a restart loses nothing ---------- */
  // Saving is crash-safe: the new history goes to a temporary file first and is then renamed into place (a rename
  // is all-or-nothing), and the previous save is kept as session.json.bak. A damaged file is never overwritten:
  // it's moved aside and the backup is loaded instead.
  const DIR = path.join(webRoot, '.kerf');
  const FILE = path.join(DIR, 'session.json');
  const BAK = FILE + '.bak';
  // Files Tovi has temporarily changed and must put back if it stops before finishing (PR pictures).
  let pending = null; // Map(file → content to put back)
  let saveError = null, loadProblem = null;
  function save() {
    const tmp = `${FILE}.tmp-${process.pid}`;
    try {
      fs.mkdirSync(DIR, { recursive: true });
      const data = JSON.stringify({ v: 1, history: editor.history, versions, chat, comments, direction, handoff, peek: peek ? { n: peek.n, current: [...peek.current] } : null, pending: pending ? [...pending] : null });
      const fd = fs.openSync(tmp, 'w', 0o600);
      try { fs.writeSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      if (fs.existsSync(FILE)) fs.renameSync(FILE, BAK);
      fs.renameSync(tmp, FILE);
      saveError = null;
      return true;
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }); } catch {}
      saveError = `Tovi couldn’t save this project’s history (${e.code || e.message}). Your edits are in the files, but undo and versions may not survive a restart. Check there’s free disk space.`;
      logError('recovery', e, { what: 'save history' });
      return false;
    }
  }
  const readSaved = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  function load() {
    let d = readSaved(FILE);
    if (!d && fs.existsSync(FILE)) {
      // Damaged (for example cut short by a crash): keep it for inspection, never overwrite it.
      const aside = path.join(DIR, `session.damaged-${Date.now()}.json`);
      try { fs.renameSync(FILE, aside); } catch {}
      d = readSaved(BAK);
      loadProblem = d
        ? 'Tovi’s saved history for this project was damaged, so it loaded the copy from the save before. The last change may be missing from undo and versions.'
        : 'Tovi’s saved history for this project was damaged and there was no backup, so undo and versions start fresh. Your files weren’t changed.';
      logError('recovery', { name: 'KerfError', message: loadProblem }, { kept: path.relative(webRoot, aside) });
    } else if (!d) d = readSaved(BAK); // stopped between the two renames
    if (!d) return;
    // A restart in the middle of "show before" or PR pictures: put the real files back first.
    for (const [file, content] of [...(d.peek?.current || []), ...(d.pending || [])]) { try { fs.writeFileSync(file, content); } catch {} }
    // Entries for files that no longer exist are kept (so versions still line up); undo explains them.
    editor.history.push(...(d.history || []));
    versions.push(...(d.versions || []).filter((v) => v.to <= editor.history.length));
    chat = d.chat || chat;
    comments = Array.isArray(d.comments) ? d.comments : [];
    direction = d.direction || null;
    handoff = { sent: 0, bases: {}, ...(d.handoff || {}) };
    save();
  }
  // Never commit Tovi's own folder.
  function ignoreInGit() {
    try {
      const root = spawnSync('git', ['rev-parse', '--git-common-dir'], { cwd: webRoot, encoding: 'utf8' }).stdout.trim();
      if (!root) return;
      const ex = path.resolve(webRoot, root, 'info', 'exclude');
      const cur = fs.existsSync(ex) ? fs.readFileSync(ex, 'utf8') : '';
      if (!cur.includes('.kerf/')) { fs.mkdirSync(path.dirname(ex), { recursive: true }); fs.appendFileSync(ex, (cur.endsWith('\n') || !cur ? '' : '\n') + '# Tovi session data\n**/.kerf/\n'); }
    } catch {}
  }

  const end = () => (versions.length ? versions[versions.length - 1].to : 0);
  const entries = (from, to) => editor.history.slice(from, to);
  const describe = (h) => {
    const s = h.summary;
    const code = [s.removed.length || s.added.length ? `${s.removed.join(' ') || '—'} → ${s.added.join(' ')}` : '', ...(s.props || []).map((p) => `${p.name}=${p.to}`)].filter(Boolean).join(' · ');
    return { file: h.rel, loc: h.loc, name: h.change?.name || null, label: (s.labels || []).join(' · ') || code, code, source: h.source || 'hand' };
  };

  // Who made the changes: the designer's name (Settings), read fresh so a change applies at once.
  const authorName = () => readPerson(webRoot);
  // Save a version. Autosaves happen on their own; named ones are saved (and named) by the designer.
  // Naming with nothing new to save names the latest version instead.
  function snapshot(opts = {}) {
    const kind = opts.kind === 'named' || opts.name ? 'named' : 'auto';
    const name = opts.name ? String(opts.name).trim().slice(0, 80) : null;
    if (editor.history.length > end()) versions.push({ n: versions.length + 1, at: Date.now(), from: end(), to: editor.history.length, kind, name, by: authorName() });
    else if (kind === 'named' && versions.length) Object.assign(versions[versions.length - 1], { kind, name: name || versions[versions.length - 1].name });
    return list();
  }
  function rename(n, name) {
    const v = versions.find((x) => x.n === n);
    if (!v) throw new KerfError('That version no longer exists.');
    v.name = String(name || '').trim().slice(0, 80) || null;
    v.kind = v.name ? 'named' : v.kind || 'auto';
    return list();
  }
  function list() {
    return {
      versions: versions.map((v) => ({ n: v.n, at: v.at, kind: v.kind || 'auto', name: v.name || null, by: v.by || authorName(), changes: entries(v.from, v.to).map(describe) })),
      by: authorName(),
      draft: entries(end(), editor.history.length).map(describe),
      peeking: peek ? peek.n : null,
      // Changes already in a pull request: the first `sent` entries (in history order).
      sent: Math.min(handoff.sent, editor.history.length),
    };
  }
  // Undo every edit after version n (n = 0 means back to the start).
  function restore(n) {
    if (peek) unpeekNow();
    const target = n === 0 ? 0 : versions.find((v) => v.n === n)?.to;
    if (target == null) throw new KerfError('That version no longer exists.');
    while (editor.history.length > target) editor.undo();
    while (versions.length && versions[versions.length - 1].to > target) versions.pop();
    return list();
  }
  // Show the files as they were before version n, without losing anything.
  function peekBefore(n) {
    if (peek) unpeekNow();
    const v = versions.find((x) => x.n === n);
    if (!v) throw new KerfError('That version no longer exists.');
    const before = new Map();
    for (const h of entries(v.from, editor.history.length)) for (const f of [h, ...(h.more || [])]) if (!before.has(f.file)) before.set(f.file, f.before);
    const current = new Map();
    for (const [f, content] of before) { if (!fs.existsSync(f)) continue; current.set(f, fs.readFileSync(f, 'utf8')); fs.writeFileSync(f, content); }
    peek = { n, current };
    return list();
  }
  function unpeekNow() {
    if (!peek) return;
    for (const [f, content] of peek.current) fs.writeFileSync(f, content);
    peek = null;
  }

  /* ---------- git ---------- */
  function git(args, cwd, opts = {}) {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8', ...opts });
    if (r.error) throw new KerfError('Git isn’t available on this computer.');
    if (r.status !== 0) throw new KerfError((r.stderr || r.stdout || `git ${args[0]} failed`).trim().split('\n').slice(-2).join(' '));
    return r.stdout.trim();
  }
  const hasGh = () => spawnSync('gh', ['--version'], { encoding: 'utf8' }).status === 0;
  function repoInfo() {
    let root, branch, remote = '';
    try { root = git(['rev-parse', '--show-toplevel'], webRoot); } catch { return { git: false }; }
    branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], root);
    try { remote = git(['remote', 'get-url', 'origin'], root); } catch {}
    const m = remote.match(/github\.com[:/]([^/]+)\/(.+?)(\.git)?$/);
    const files = [...new Set(editor.history.flatMap((h) => [h, ...(h.more || [])].map((f) => path.relative(root, f.file))))];
    // Porcelain lines start with a status column that can be a space, so don't trim them.
    const st = spawnSync('git', ['status', '--porcelain', '--', ...(files.length ? files : ['.'])], { cwd: root, encoding: 'utf8' }).stdout || '';
    const dirty = st.split('\n').filter((l) => l.length > 3).map((l) => l.slice(3));
    // Images uploaded through Tovi and used in the changed files ship with the PR.
    const ups = new Set();
    for (const h of editor.history) {
      let content = '';
      try { content = fs.readFileSync(h.file, 'utf8'); } catch {}
      for (const m of content.matchAll(/["'(]\/kerf\/([\w.-]+\.(?:png|jpe?g|gif|webp|svg|avif))/gi)) {
        const p = path.join(webRoot, 'public', 'kerf', m[1]);
        if (fs.existsSync(p)) ups.add(path.relative(root, p));
      }
    }
    const upDirty = ups.size ? spawnSync('git', ['status', '--porcelain', '--', ...ups], { cwd: root, encoding: 'utf8' }).stdout.split('\n').filter((l) => l.length > 3).map((l) => l.slice(3)) : [];
    return { git: true, root, branch, remote, repo: m ? `${m[1]}/${m[2]}` : null, files: [...files.filter((f) => dirty.includes(f)), ...upDirty], gh: hasGh() };
  }
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'design-updates';
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');

  // Plain words for the ways a push can fail. The work is already committed on the branch, so nothing is lost.
  function pushError(msg, branch) {
    const kept = ` Your changes are safe on the branch ${branch}; Hand off again to retry.`;
    if (/Permission denied|could not read Username|Authentication failed|403|denied to|not found|access rights|repository exists|not appear to be a git/i.test(msg)) return new KerfError(`GitHub didn’t accept the push. Sign in to GitHub on this Mac (in Terminal: gh auth login) with an account that can push to this repository.${kept}`);
    if (/rejected|non-fast-forward|fetch first/i.test(msg)) return new KerfError(`GitHub has newer work on ${branch} than this copy. Ask a developer to merge it, or start a new hand off from the main branch.${kept}`);
    if (/Could not resolve host|unable to access|timed out|Network/i.test(msg)) return new KerfError(`Tovi couldn’t reach GitHub. Check your internet connection.${kept}`);
    return new KerfError(`The push to GitHub failed: ${String(msg).replace(/[.\s]+$/, '')}.${kept}`);
  }
  const ghJson = (args, cwd) => { const r = spawnSync('gh', args, { cwd, encoding: 'utf8' }); try { return r.status === 0 ? JSON.parse(r.stdout) : null; } catch { return null; } };

  // Build the app (Vite projects) into a throwaway folder, so a change that breaks the build never reaches
  // developers. Only a failure in a file Tovi changed blocks the hand off: a build that was already broken
  // before Tovi isn't the designer's problem to fix.
  // TypeScript projects: a type error in a file Tovi changed blocks the hand off too (Vite and Next.js don't check
  // types while running). Errors in other files were there before Tovi and are left to developers. A slow or
  // missing checker never blocks.
  function typeCheck(info) {
    const tsc = [webRoot, path.dirname(webRoot), info.root].map((d) => path.join(d, 'node_modules', '.bin', 'tsc')).find((f) => fs.existsSync(f));
    if (!tsc || !fs.existsSync(path.join(webRoot, 'tsconfig.json'))) return;
    const r = spawnSync(tsc, ['--noEmit', '-p', 'tsconfig.json', '--pretty', 'false'], { cwd: webRoot, encoding: 'utf8', timeout: 90000, maxBuffer: 16 * 1024 * 1024 });
    if (r.status === 0 || r.error || r.signal) return;
    const lines = String(r.stdout || '').split('\n').filter((l) => /error TS\d+/.test(l));
    const own = info.files.map((f) => path.relative(webRoot, path.join(info.root, f)));
    const hit = lines.find((l) => own.some((f) => l.startsWith(f + '(')));
    if (!hit) return;
    const msg = hit.replace(/^.*error TS\d+:\s*/, '');
    throw new KerfError(`The change in ${hit.split('(')[0]} has a type error developers would have to fix (${msg.slice(0, 160)}), so Tovi won’t send it. Undo the last change and try again.`);
  }

  function buildCheck(info) {
    typeCheck(info);
    const vite = path.join(webRoot, 'node_modules', '.bin', 'vite');
    const hasConfig = ['vite.config.js', 'vite.config.mjs', 'vite.config.ts', 'vite.config.mts', 'vite.config.cjs'].some((f) => fs.existsSync(path.join(webRoot, f)));
    if (!hasConfig || !fs.existsSync(vite)) return;
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'tovi-build-'));
    try {
      const r = spawnSync(vite, ['build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], { cwd: webRoot, encoding: 'utf8', timeout: 120000, env: { ...process.env, NODE_ENV: 'production' } });
      if (r.status === 0 || r.error) return;
      const log = `${r.stderr || ''}\n${r.stdout || ''}`;
      const hit = info.files.find((f) => log.includes(path.basename(f)));
      if (!hit) return;
      const lines = log.split('\n').map((l) => l.trim()).filter(Boolean), at = lines.findIndex((l) => /^error during build/i.test(l));
      const line = (at > -1 ? lines[at + 1] : lines.find((l) => /error/i.test(l) && l.length < 300)) || 'the build failed';
      throw new KerfError(`The app doesn’t build with the change in ${path.basename(hit)} (${line.replace(/^\[?error\]?:?\s*/i, '')}), so Tovi won’t send it. Undo the last change and try again.`);
    } finally { fs.rmSync(out, { recursive: true, force: true }); }
  }

  // Commit Tovi's edits on a kerf/ branch, push it, and open (or update) the pull request.
  //  - every changed code file must still parse, and the app must still build, so a broken change never reaches developers
  //  - a branch whose PR was merged or closed isn't reused: a new branch and PR are made
  //  - the PR targets the branch the designer started from
  //  - if the push fails, the commit stays on the branch and the next Hand off just pushes again
  // Before/after pictures of each page changed since the last hand off, taken by Tovi's hidden Chrome:
  // "after" is the app as it is now; "before" briefly puts back the files as they were, then restores them.
  // Returns [{ page, before: Buffer|null, after: Buffer|null }] (empty when Chrome isn't available).
  async function takePictures(origin, fresh) {
    if (!origin || !fresh.length || !chromePath()) return [];
    const pages = changedPages(fresh, 3);
    const shoot = async (p) => {
      const r = await realShots({ origin, path: p, width: 1280, height: 800, full: true, maxH: 2400 }).catch(() => null);
      return r?.full ? Buffer.from(r.full, 'base64') : null;
    };
    const shots = [];
    for (const p of pages) shots.push({ page: p, before: null, after: await shoot(p) });
    const before = contentBefore(fresh);
    // Remember what to put back before changing anything, so a crash here can't leave the old files in place.
    const now = new Map([...before.keys()].filter((f) => fs.existsSync(f)).map((f) => [f, fs.readFileSync(f, 'utf8')]));
    pending = now;
    if (!save()) { pending = null; return shots; } // can't record the way back: skip the "before" pictures
    try {
      for (const f of now.keys()) fs.writeFileSync(f, before.get(f));
      await new Promise((r) => setTimeout(r, 900)); // let the dev server notice the files
      for (const s of shots) s.before = await shoot(s.page);
    } finally {
      for (const [f, content] of now) fs.writeFileSync(f, content);
      pending = null;
      save();
    }
    await new Promise((r) => setTimeout(r, 600));
    return shots;
  }
  // Put the pictures on the side branch and return the markdown for the PR ('' if anything fails).
  function picturesMarkdown(info, branch, shots, id) {
    if (!info.repo || !shots.some((x) => x.before || x.after)) return '';
    const name = (p) => (p === '/' ? 'home' : p.replace(/^\/|\/$/g, '').replace(/[^\w-]+/g, '-')) || 'page';
    const files = [];
    for (const x of shots) for (const k of ['before', 'after']) if (x[k]) files.push({ name: `${name(x.page)}-${k}-${stamp()}.jpg`, data: x[k], page: x.page, k });
    const sha = pushShots({ root: info.root, branch, files, id });
    if (!sha) return '';
    return shotsMarkdown(shots.map((x) => ({ page: x.page, before: x.before ? shotUrl(info.repo, sha, files.find((f) => f.page === x.page && f.k === 'before').name) : null, after: x.after ? shotUrl(info.repo, sha, files.find((f) => f.page === x.page && f.k === 'after').name) : null })), branch);
  }

  // For each file going into the hand off, the content to commit: the committed version (HEAD) with only
  // Tovi's own changes since the last hand off replayed on top, one edit at a time. Each history entry knows
  // exactly what that edit changed (its before → after), so a developer's unsaved edits in the same file, made
  // before, between or after Tovi's edits, are never committed; they stay in the working copy as they were.
  // Replaying uses a three-way merge (git merge-file), with a lines-only patch as the fallback for edits on
  // neighbouring lines. If neither fits, the hand off stops with a plain message.
  // Returns Map(repo-relative file → content, or null for "add the file as it is", e.g. uploaded images).
  function toviContent(info, fresh) {
    const steps = new Map();
    for (const h of fresh) for (const f of [h, ...(h.more || [])]) { if (!steps.has(f.file)) steps.set(f.file, []); steps.get(f.file).push(f); }
    const out = new Map();
    for (const rel of info.files) {
      const abs = path.join(info.root, rel);
      if (!steps.has(abs)) {
        // Uploaded images Tovi added are sent as they are; any other file only has changes from outside Tovi.
        if (/^(.*[\\/])?public[\\/]kerf[\\/]/.test(rel)) out.set(rel, null);
        continue;
      }
      const head = spawnSync('git', ['show', `HEAD:${rel}`], { cwd: info.root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      let content = head.status === 0 ? head.stdout : steps.get(abs)[0].before;
      for (const e of steps.get(abs)) {
        content = content === e.before ? e.after : replay(content, e.before, e.after);
        if (content == null) throw new KerfError(`${rel} has other changes in the same lines Tovi changed, so Tovi can’t separate yours safely. Ask a developer to commit or put aside their changes to ${path.basename(rel)}, then Hand off again.`);
      }
      out.set(rel, content);
    }
    return out;
  }
  // ours + (base → theirs), or null when it can't be done safely.
  function replay(ours, base, theirs) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tovi-merge-'));
    try {
      const [o, b, t] = ['ours', 'base', 'theirs'].map((n) => path.join(tmp, n));
      fs.writeFileSync(o, ours); fs.writeFileSync(b, base); fs.writeFileSync(t, theirs);
      const m = spawnSync('git', ['merge-file', '-p', o, b, t], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      if (m.status === 0) return m.stdout;
      return applyLinesOnly(fs.mkdtempSync(path.join(tmp, 'p-')), ours, base, theirs);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  function applyLinesOnly(dir, ours, base, theirs) {
    for (const [d, c] of [['base', base], ['theirs', theirs], ['work', ours]]) { fs.mkdirSync(path.join(dir, d)); fs.writeFileSync(path.join(dir, d, 'f'), c); }
    const diff = spawnSync('git', ['diff', '--no-index', '--no-color', '-U0', 'base/f', 'theirs/f'], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (diff.status !== 1 || !diff.stdout) return null;
    const ap = spawnSync('git', ['apply', '--unidiff-zero', '-p2', '--directory=work', '-'], { cwd: dir, input: diff.stdout, encoding: 'utf8' });
    return ap.status === 0 ? fs.readFileSync(path.join(dir, 'work', 'f'), 'utf8') : null;
  }
  // Put exactly that content in Git's staging area (the working copy isn't touched).
  function stageToviChanges(info, staged) {
    for (const [rel, content] of staged) {
      if (content == null) { git(['add', '--', rel], info.root); continue; }
      const blob = spawnSync('git', ['hash-object', '-w', '--stdin'], { cwd: info.root, input: content, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      if (blob.status !== 0) throw new KerfError(`Tovi couldn’t prepare ${rel} for the pull request.`);
      const mode = (spawnSync('git', ['ls-files', '-s', '--', rel], { cwd: info.root, encoding: 'utf8' }).stdout.split(' ')[0]) || '100644';
      git(['update-index', '--add', '--cacheinfo', `${/^100(644|755)$/.test(mode) ? mode : '100644'},${blob.stdout.trim()},${rel}`], info.root);
    }
  }

  // While a hand off runs, nothing else may change the files (the pictures briefly put old versions back).
  let busy = null;
  async function pullRequest(opts) {
    if (busy) throw new KerfError('Tovi is already handing off. Wait for it to finish.');
    busy = opts.dryRun ? null : 'handoff';
    try {
      const r = await handOff(opts);
      if (!opts.dryRun) logEvent('pr', r.updated ? 'Hand off updated a pull request' : 'Hand off', { files: r.files?.length, pictures: r.pictures, viaGh: !r.needsGitHubStep });
      return r;
    } finally { busy = null; }
  }
  async function handOff({ title, body, dryRun, origin, pictures = true }) {
    if (peek) throw new KerfError('Close the before view first.');
    snapshot();
    const info = repoInfo();
    if (!info.git) throw new KerfError('This project isn’t a Git repository, so there’s nothing to open a pull request on.');
    if (!info.remote) throw new KerfError('This project isn’t connected to GitHub yet, so there’s nowhere to send it.');
    if (info.branch === 'HEAD') throw new KerfError('This copy of the project isn’t on a branch (Git calls it a “detached HEAD”), so Tovi can’t tell where your pull request should go. Ask a developer to switch it to the main branch, then Hand off again.');
    title = String(title || 'Design updates from Tovi').trim();
    const onKerf = info.branch.startsWith('kerf/');
    const pr = onKerf && info.gh ? ghJson(['pr', 'view', info.branch, '--json', 'url,state'], info.root) : null;
    const reuse = onKerf && (!pr || pr.state === 'OPEN');
    // Committed but never pushed (a failed push last time)?
    const up = spawnSync('git', ['rev-list', '--count', '@{u}..HEAD'], { cwd: info.root, encoding: 'utf8' });
    const unpushed = onKerf && (up.status !== 0 || +up.stdout.trim() > 0);
    if (!info.files.length && !(reuse && unpushed)) throw new KerfError(pr && pr.state !== 'OPEN' ? 'Everything here is already in a pull request.' : 'There are no changes to send yet.');
    let branch = reuse ? info.branch : `kerf/${slug(title)}-${stamp()}`;
    // Two hand offs with the same title in the same minute: keep the names apart.
    for (let i = 2; !reuse && spawnSync('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: info.root }).status === 0; i++) branch = `kerf/${slug(title)}-${stamp()}-${i}`;
    const base = onKerf ? handoff.bases[info.branch] || null : info.branch;
    const plan = { branch, base, files: info.files, title };
    if (dryRun) return { dryRun: true, reuse, unpushed, ...plan };
    // Exactly what goes in the commit: Tovi's changes only (a developer's unsaved work in the same files stays put).
    const staged = toviContent(info, editor.history.slice(handoff.sent || 0));
    if (!staged.size && !(reuse && unpushed)) throw new KerfError('The changed files only hold changes made outside Tovi, so there’s nothing of yours to send.');
    for (const [f, content] of staged) {
      if (!/\.[cm]?[jt]sx?$/.test(f) || content == null) continue;
      try { parseCode(content, { strict: true, file: f }); }
      catch (e) { throw new KerfError(`${f} has a code error (${String(e.message).split('\n')[0]}), so Tovi won’t send it. Undo the last change and try again.`); }
    }
    buildCheck(info);
    const fresh = editor.history.slice(handoff.sent || 0);
    const shots = info.files.length && pictures !== false ? await takePictures(origin, fresh) : [];
    const id = [];
    try { git(['config', 'user.email'], info.root); } catch {
      // No git identity in this copy: use the GitHub account's noreply address if gh knows it.
      const u = hasGh() ? spawnSync('gh', ['api', 'user', '--jq', '.login + " " + (.id|tostring)'], { encoding: 'utf8' }).stdout.trim().split(' ') : [];
      id.push('-c', `user.name=${u[0] || readPerson(webRoot) || 'Tovi'}`, '-c', `user.email=${u[1] ? `${u[1]}+${u[0]}` : 'kerf'}@users.noreply.github.com`);
    }
    if (branch !== info.branch) git(['checkout', '-b', branch], info.root);
    if (base) handoff.bases[branch] = base;
    if (info.files.length) {
      stageToviChanges(info, staged);
      git([...id, 'commit', '-m', title, '-m', String(body || '')], info.root);
    }
    handoff.sent = editor.history.length;
    save();
    try { git(['push', '-u', 'origin', branch], info.root); } catch (e) { throw pushError(e.message, branch); }
    const pics = shots.length ? picturesMarkdown(info, branch, shots, id) : '';
    const withPics = (t) => (pics ? `${t}\n\n${pics}` : t);
    let url = null, updated = false, viaGh = false, ghProblem = null;
    if (info.gh && reuse && pr?.url) {
      // An open PR from this branch: the push updated it. Say what's new in a comment.
      url = pr.url; updated = true; viaGh = true;
      if (info.files.length) spawnSync('gh', ['pr', 'comment', branch, '--body', withPics(`**More design updates**\n\n${String(body || title)}`)], { cwd: info.root, encoding: 'utf8' });
    } else if (info.gh) {
      const made = spawnSync('gh', ['pr', 'create', '--head', branch, ...(base ? ['--base', base] : []), '--title', title, '--body', withPics(String(body || ''))], { cwd: info.root, encoding: 'utf8' });
      if (made.status === 0) { url = made.stdout.trim().split('\n').pop(); viaGh = true; }
      else {
        // The branch is pushed either way; say why the pull request itself needs one more click on GitHub.
        const err = String(made.stderr || '');
        ghProblem = /auth|login|token|401/i.test(err) ? 'Your GitHub sign-in has expired, so Tovi couldn’t open the pull request itself. Sign in again from Tovi’s start page; for now, finish it on GitHub.'
          : /already exists/i.test(err) ? 'A pull request for this branch already exists on GitHub.'
          : /No commits between|must be a collaborator|permission/i.test(err) ? 'GitHub didn’t let this account open the pull request. Finish it on GitHub, or ask for access to the repository.'
          : 'GitHub didn’t open the pull request automatically. Finish it on GitHub.';
        logError('github', { name: 'KerfError', message: `gh pr create failed: ${err.split('\n')[0]}` });
      }
    }
    if (!url && info.repo) url = `https://github.com/${info.repo}/compare/${base ? `${encodeURIComponent(base)}...` : ''}${encodeURIComponent(branch)}?expand=1`;
    return { ...plan, url, updated, needsGitHubStep: !viaGh, ghProblem, pictures: !!pics };
  }

  ignoreInGit();
  load();
  const setDirection = (x) => {
    if (!x) { direction = null; save(); return null; }
    const refs = (Array.isArray(x.refs) ? x.refs : []).slice(0, 3).filter((r) => r && /^image\/(jpeg|png)$/.test(r.media_type) && typeof r.data === 'string' && r.data.length < 1.5e6).map((r) => ({ media_type: r.media_type, data: r.data, thumb: String(r.thumb || '').slice(0, 60000), name: String(r.name || 'reference').slice(0, 80) }));
    direction = { preset: String(x.preset || '').slice(0, 40), text: String(x.text || '').slice(0, 600), refs };
    save();
    return direction;
  };
  return { busy: () => busy, saveError: () => saveError, loadProblem: () => loadProblem, save, direction: () => direction, setDirection, comments: () => comments, setComments: (list) => { comments = cleanComments(list); save(); return comments; }, chat: () => chat, setChat: (c) => { chat = { messages: (c.messages || []).slice(-200), notes: c.notes || [] }; save(); }, snapshot, rename, list, restore, peekBefore, unpeek: () => { unpeekNow(); return list(); }, isPeeking: () => !!peek, repoInfo, pullRequest };
}
