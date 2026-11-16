// Getting a Mac ready for Tovi, without Terminal: check what's installed (Node, Git, the GitHub app "gh", Chrome,
// disk space), sign in to GitHub on GitHub's own page (a one-time code, never a password or token typed into
// Tovi), and list the person's repositories so they can pick one instead of pasting a link.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { chromePath } from './shots.mjs';

const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 10000, env: { ...process.env, GH_NO_UPDATE_NOTIFIER: '1', GH_PROMPT_DISABLED: '1' }, ...opts });
  return { ok: !r.error && r.status === 0, out: String(r.stdout || '').trim(), err: String(r.stderr || '').trim(), missing: r.error?.code === 'ENOENT' };
};
const ver = (s) => (String(s).match(/(\d+\.\d+(\.\d+)?)/) || [])[1] || null;

// The GitHub account this Mac is signed in to through gh, or null.
export function githubLogin() {
  const r = run('gh', ['api', 'user', '--jq', '.login'], { timeout: 8000 });
  return r.ok && /^[\w-]{1,40}$/.test(r.out) ? r.out : null;
}

// Everything Tovi needs, each with ok, a plain status and (when not ok) what to do.
export function doctor() {
  const checks = [];
  const nodeV = process.versions.node, nodeOk = +nodeV.split('.')[0] >= 20;
  checks.push({ id: 'node', name: 'Node.js', ok: nodeOk, detail: `Version ${nodeV}`, fix: nodeOk ? null : 'Tovi needs Node.js 20 or newer. The Tovi Mac app includes it; otherwise install it from nodejs.org.' });
  const git = run('git', ['--version']);
  // On a Mac without Apple's command line tools, /usr/bin/git exists but only asks for them to be installed.
  const gitOk = git.ok && /git version/.test(git.out);
  checks.push({ id: 'git', name: 'Git', ok: gitOk, detail: gitOk ? `Version ${ver(git.out)}` : 'Not installed', fix: gitOk ? null : 'Tovi uses Git to copy projects and send changes. Install Apple’s free command line tools (a few minutes).', action: gitOk || process.platform !== 'darwin' ? null : 'install-git' });
  const gh = run('gh', ['--version']);
  checks.push({ id: 'gh', name: 'GitHub app (gh)', ok: gh.ok, detail: gh.ok ? `Version ${ver(gh.out)}` : 'Not installed', fix: gh.ok ? null : 'Tovi uses GitHub’s own app to sign in and open pull requests. The Tovi Mac app includes it; otherwise install it from cli.github.com.' });
  const login = gh.ok ? githubLogin() : null;
  checks.push({ id: 'github', name: 'GitHub account', ok: !!login, detail: login ? `Signed in as ${login}` : 'Not signed in', fix: login ? null : gh.ok ? 'Sign in so Tovi can open your repositories and send pull requests.' : 'Install the GitHub app first.', action: login || !gh.ok ? null : 'github-login' });
  const chrome = chromePath();
  checks.push({ id: 'chrome', name: 'Chrome', ok: !!chrome, optional: true, detail: chrome ? 'Found' : 'Not found', fix: chrome ? null : 'Optional. With Chrome (or Edge, Brave), Tovi adds before/after pictures to pull requests and reviews pages more accurately.' });
  let freeGB = null;
  try { const s = fs.statfsSync(os.homedir()); freeGB = Math.round((s.bavail * s.bsize) / 1e9); } catch {}
  checks.push({ id: 'disk', name: 'Free space', ok: freeGB == null || freeGB >= 2, detail: freeGB == null ? 'Unknown' : `${freeGB} GB free`, fix: freeGB != null && freeGB < 2 ? 'Projects need room for their packages (often 0.5–1 GB each). Free up some space.' : null });
  return { ready: checks.every((c) => c.ok || c.optional), login, checks, platform: process.platform, arch: process.arch, os: os.release() };
}

// Apple's own installer for the command line tools (it asks the person first).
export function installGit() {
  if (process.platform !== 'darwin') return { ok: false, error: 'Install Git from git-scm.com.' };
  const r = run('xcode-select', ['--install']);
  if (r.ok || /already installed/i.test(r.err)) return { ok: true };
  return { ok: false, error: 'macOS couldn’t start the installer. Open Software Update, or run “xcode-select --install” in Terminal.' };
}

/* ---------- GitHub sign-in (device code on github.com) ---------- */
let login = null; // { proc, code, url, state: 'waiting'|'done'|'failed', error }
export function startGithubLogin() {
  if (login?.state === 'waiting' && login.proc.exitCode === null) return publicLogin();
  return new Promise((resolve) => {
    // BROWSER=true stops gh opening a browser itself: Tovi's page shows the code first, then opens GitHub.
    const proc = spawn('gh', ['auth', 'login', '--hostname', 'github.com', '--web', '--git-protocol', 'https', '--skip-ssh-key'], { env: { ...process.env, BROWSER: 'true', GH_NO_UPDATE_NOTIFIER: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
    login = { proc, code: null, url: 'https://github.com/login/device', state: 'waiting', error: null };
    const me = login;
    let out = '';
    const settle = () => resolve(publicLogin());
    const t = setTimeout(settle, 8000);
    const on = (d) => {
      out += d;
      const m = out.match(/\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/);
      if (m && !me.code) { me.code = m[1]; clearTimeout(t); settle(); }
      if (/Press Enter/i.test(out)) proc.stdin.write('\n');
    };
    proc.stdout.on('data', on);
    proc.stderr.on('data', on);
    proc.on('error', () => { me.state = 'failed'; me.error = 'The GitHub app (gh) isn’t installed.'; clearTimeout(t); settle(); });
    proc.on('close', (code) => {
      if (code === 0) {
        me.state = 'done';
        // Let Git use this sign-in too, so private repos clone and pushes work.
        run('gh', ['auth', 'setup-git', '--hostname', 'github.com']);
      } else if (me.state === 'waiting') { me.state = 'failed'; me.error = 'GitHub sign-in didn’t finish. Try again.'; }
      clearTimeout(t); settle();
    });
    // Device codes expire after 15 minutes.
    setTimeout(() => { if (me.proc.exitCode === null) { me.proc.kill(); me.state = 'failed'; me.error = 'The code expired. Start again.'; } }, 15 * 60 * 1000).unref();
  });
}
export function cancelGithubLogin() { if (login?.proc?.exitCode === null) login.proc.kill(); login = null; return { state: 'idle' }; }
function publicLogin() {
  if (!login) return { state: 'idle' };
  return { state: login.state, code: login.code, url: login.url, error: login.error, login: login.state === 'done' ? githubLogin() : null };
}
export const githubLoginStatus = publicLogin;

/* ---------- your repositories ---------- */
// The repositories this account owns, collaborates on or can see through its organisations, most recently
// pushed first. Names only; nothing is downloaded.
export function myRepos() {
  const r = run('gh', ['api', '/user/repos?affiliation=owner,collaborator,organization_member&sort=pushed&per_page=100', '--jq', '[.[] | {name: .full_name, private: .private, pushed: .pushed_at, lang: .language, archived: .archived}]'], { timeout: 15000, maxBuffer: 8 * 1024 * 1024 });
  if (!r.ok) return { signedIn: !r.missing && !/auth login|not logged/i.test(r.err) ? null : false, repos: [] };
  try { return { signedIn: true, repos: JSON.parse(r.out).filter((x) => !x.archived) }; } catch { return { signedIn: true, repos: [] }; }
}

// Is this GitHub repository the person's own (theirs, a collaborator's, or their organisation's)?
// Unknown (not signed in, offline) counts as "not known to be yours".
export function isMine(owner, repo) {
  const r = run('gh', ['api', `/repos/${owner}/${repo}`, '--jq', '.permissions.push // false'], { timeout: 10000 });
  return r.ok && r.out === 'true';
}
