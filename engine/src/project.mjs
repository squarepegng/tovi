// Open a project from a GitHub link or a folder: fetch it, find the web app
// inside, install it, and start it with Tovi attached.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { githubLogin, isMine } from './setup.mjs';
import { mainCss } from './tailwind4.mjs';
import { redact } from './log.mjs';

const redactLog = (s) => redact(s);

// Plain words for the usual reasons a download from GitHub fails.
function cloneProblem(log, name) {
  if (/not found|Could not resolve to a Repository|404/i.test(log)) return `Tovi couldn’t find ${name} on GitHub. Check the link. If it’s private, sign in to GitHub with an account that can see it.`;
  if (/could not read Username|Authentication failed|terminal prompts disabled|403/i.test(log)) return `GitHub didn’t let Tovi download ${name}. Sign in to GitHub with an account that can see it.`;
  if (/Could not resolve host|unable to access|timed out|Network/i.test(log)) return 'Tovi couldn’t reach GitHub. Check your internet connection and try again.';
  if (/No space left/i.test(log)) return 'Your Mac ran out of disk space while downloading. Free up some space and try again.';
  return null;
}

export const PROJECTS_DIR = path.join(os.homedir(), 'Kerf', 'projects');
import { publicUrl } from './cloud.mjs';
const RUNNER = path.join(path.dirname(fileURLToPath(import.meta.url)), '../bin/kerf.mjs');

// "https://github.com/acme/web", "github.com/acme/web.git", "acme/web" → { owner, repo }
export function parseGitHub(input) {
  const s = String(input).trim();
  if (/^[/~.]/.test(s)) return null; // a folder path
  const m = s.match(/^(?:https?:\/\/)?(?:www\.)?(?:github\.com\/)?([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/);
  return m ? { owner: m[1], repo: m[2] } : null;
}

function run(cmd, args, cwd, log) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, env: { ...process.env, CI: '1', GIT_TERMINAL_PROMPT: '0' } }); // never wait on a hidden password prompt
    const out = (d) => log(String(d));
    p.stdout.on('data', out);
    p.stderr.on('data', out);
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args[0]} failed (exit ${code})`))));
  });
}

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const deps = (pkg) => ({ ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) });

const TW_CONFIGS = ['tailwind.config.js', 'tailwind.config.mjs', 'tailwind.config.cjs', 'tailwind.config.ts', 'tailwind.config.mts', 'tailwind.config.cts'];
const major = (v) => { const m = String(v || '').match(/(\d+)/); return m ? +m[1] : null; };
function installedMajor(dir, name) {
  for (let d = dir; d; d = path.dirname(d) === d ? null : path.dirname(d)) {
    const v = readJson(path.join(d, 'node_modules', name, 'package.json'))?.version;
    if (v) return major(v);
  }
  return null;
}

// Can Tovi open this app? Returns null if yes, or a plain reason why not.
export function appProblem(dir) {
  const d = deps(readJson(path.join(dir, 'package.json')));
  const tw = TW_CONFIGS.find((f) => fs.existsSync(path.join(dir, f)));
  if (!d.react) return 'Tovi works with React apps, and this one doesn’t use React.';
  if (d['react-scripts']) return 'This app uses Create React App. Tovi supports apps built with Vite or Next.js.';
  if (Object.keys(d).some((k) => k.startsWith('@remix-run/'))) return 'This is a Remix app. Tovi supports apps built with Vite or Next.js; Remix is not supported yet.';
  if (d.astro) return 'This is an Astro site. Tovi supports React apps built with Vite or Next.js.';
  if (d.gatsby) return 'This is a Gatsby site. Tovi supports apps built with Vite or Next.js.';
  if (!d.next && !d.vite) return 'Tovi supports apps built with Vite or Next.js, and couldn’t tell how this one is built.';
  if (d.next && (installedMajor(dir, 'next') ?? major(d.next)) < 13) return 'This app uses Next.js 12 or older. Tovi needs Next.js 13 or newer.';
  if (!d.tailwindcss && !tw) return 'This app isn’t styled with Tailwind CSS, which Tovi uses to change styles.';
  // Tailwind v4 keeps its theme in CSS: Tovi needs the stylesheet that imports Tailwind.
  if ((installedMajor(dir, 'tailwindcss') ?? major(d.tailwindcss)) >= 4) return mainCss(dir) ? null : 'This app uses Tailwind CSS v4, and Tovi couldn’t find the CSS file that loads it (the one with @import "tailwindcss").';
  if (!tw) return 'Tovi couldn’t find this app’s tailwind.config file.';
  return null;
}

// Find folders that hold a React web app, up to three levels deep, with whether Tovi can open each.
export function findApps(repoRoot) {
  const found = [];
  const visit = (dir, depth) => {
    const pkg = readJson(path.join(dir, 'package.json'));
    const d = deps(pkg);
    if (pkg && d.react) {
      found.push({
        dir,
        rel: path.relative(repoRoot, dir) || '.',
        name: pkg.name || path.basename(dir),
        framework: d.next ? 'next' : d.vite ? 'vite' : 'other',
        tailwindConfig: TW_CONFIGS.find((f) => fs.existsSync(path.join(dir, f))) || null,
        problem: appProblem(dir),
      });
    }
    if (depth >= 3) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory() && !e.name.startsWith('.') && !['node_modules', 'dist', 'build', 'out'].includes(e.name)) visit(path.join(dir, e.name), depth + 1);
    }
  };
  visit(repoRoot, 0);
  return found;
}

// Which package manager the repo uses, and how to run it without installing anything globally.
// The repo's "packageManager" field picks the version, but only a plain version number is accepted: the field
// comes from the project, and anything else (a tag, a URL, "npm:other-package") would let it choose what npx
// downloads and runs. Without a usable pin Tovi uses a fixed major version, never "latest".
const PINNED = { pnpm: '9', yarn: '1', bun: '1' };
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
export function packageManager(repoRoot) {
  const pkg = readJson(path.join(repoRoot, 'package.json'));
  const pin = String(pkg?.packageManager || '').split('+')[0].match(/^(pnpm|yarn|npm)@(.+)$/);
  const version = (name) => (pin?.[1] === name && SEMVER.test(pin[2]) ? pin[2] : PINNED[name]);
  if (fs.existsSync(path.join(repoRoot, 'pnpm-lock.yaml')) || pin?.[1] === 'pnpm') return { name: 'pnpm', cmd: 'npx', args: ['-y', `pnpm@${version('pnpm')}`, 'install'] };
  if (fs.existsSync(path.join(repoRoot, 'bun.lockb')) || fs.existsSync(path.join(repoRoot, 'bun.lock'))) return { name: 'bun', cmd: 'npx', args: ['-y', 'bun@1', 'install'] };
  if (fs.existsSync(path.join(repoRoot, 'yarn.lock')) || pin?.[1] === 'yarn') return { name: 'yarn', cmd: 'npx', args: ['-y', `yarn@${version('yarn')}`, 'install'] };
  return { name: 'npm', cmd: 'npm', args: [fs.existsSync(path.join(repoRoot, 'package-lock.json')) ? 'ci' : 'install'] };
}

const LOCKS = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'bun.lock'];
export function lockfileNewer(repoRoot) {
  const mtime = (f) => { try { return fs.statSync(path.join(repoRoot, f)).mtimeMs; } catch { return 0; } };
  // Package managers write their own marker inside node_modules at the end of an install.
  const installed = Math.max(mtime('node_modules/.package-lock.json'), mtime('node_modules/.modules.yaml'), mtime('node_modules/.yarn-integrity'), mtime('node_modules'));
  return Math.max(...LOCKS.map(mtime)) > installed + 1000;
}

// Opened projects, keyed by id. Each keeps its own dev server.
export const projects = new Map();

// opts.trust: the person confirmed they trust a repository that isn't theirs (it runs its own setup scripts).
// opts.app: which app to open in a repository that has several (its folder, as listed in job.apps).
// A job that needs the person's answer ends with job.ask = { kind: 'trust' | 'app', … } and no url or error.
export async function openProject(source, onUpdate = () => {}, opts = {}) {
  const job = { id: null, source, step: 'Starting', log: '', url: null, error: null, apps: [], ask: null };
  const log = (s) => { job.log = redactLog(job.log + s).slice(-6000); onUpdate(job); };
  const step = (s) => { job.step = s; log(`\n› ${s}\n`); };
  try {
    let repoRoot;
    const gh = parseGitHub(source);
    if (gh) {
      job.id = `${gh.owner}-${gh.repo}`.toLowerCase();
      repoRoot = path.join(PROJECTS_DIR, job.id);
      fs.mkdirSync(PROJECTS_DIR, { recursive: true });
      if (fs.existsSync(path.join(repoRoot, '.git'))) step(`Using your copy of ${gh.owner}/${gh.repo}`);
      else {
        if (fs.existsSync(repoRoot)) throw new Error(`There’s already a folder named ${job.id} in Tovi’s projects folder that isn’t a Git copy. Move it away, then try again.`);
        // Opening a project installs it, and installing runs the project's own setup scripts. Fine for your
        // team's repos; for anyone else's, ask first.
        if (!opts.trust) {
          step('Checking the repository');
          if (!isMine(gh.owner, gh.repo)) {
            job.ask = { kind: 'trust', repo: `${gh.owner}/${gh.repo}` };
            job.step = 'Waiting for you';
            onUpdate(job);
            return job;
          }
        }
        step(`Downloading ${gh.owner}/${gh.repo} from GitHub`);
        // Into a temporary folder first, so a failed download never looks like a finished copy.
        const partial = `${repoRoot}.partial-${process.pid}-${Date.now()}`;
        try {
          // gh brings the GitHub sign-in along (private repos); plain git works for public ones without it.
          const viaGh = githubLogin() != null;
          await (viaGh
            ? run('gh', ['repo', 'clone', `${gh.owner}/${gh.repo}`, partial, '--', '--depth', '50'], PROJECTS_DIR, log)
            : run('git', ['clone', '--depth', '50', `https://github.com/${gh.owner}/${gh.repo}.git`, partial], PROJECTS_DIR, log));
          fs.renameSync(partial, repoRoot);
        } catch (e) {
          fs.rmSync(partial, { recursive: true, force: true });
          throw new Error(cloneProblem(job.log, `${gh.owner}/${gh.repo}`) || e.message);
        }
      }
    } else {
      repoRoot = path.resolve(source.replace(/^~(?=$|\/)/, os.homedir()));
      if (!fs.existsSync(path.join(repoRoot, 'package.json')) && !fs.existsSync(repoRoot)) throw new Error('That isn’t a GitHub link or a folder on this computer.');
      job.id = path.basename(repoRoot).toLowerCase();
      step(`Using the folder ${repoRoot}`);
    }
    job.repoRoot = repoRoot;

    step('Looking for a React + Tailwind app');
    const apps = findApps(repoRoot);
    job.apps = apps.map((a) => ({ rel: a.rel, name: a.name, framework: a.framework, problem: a.problem }));
    if (!apps.length) throw new Error('Tovi didn’t find a React app in this project. It works with React apps built with Vite or Next.js and styled with Tailwind CSS.');
    const openable = apps.filter((a) => !a.problem);
    // Several apps in one repository: the person picks (each listed with whether Tovi can open it and why not).
    if (openable.length > 1 && !opts.app) {
      job.ask = { kind: 'app' };
      job.step = 'Choose an app';
      onUpdate(job);
      return job;
    }
    const app = openable.find((a) => a.rel === opts.app) || openable[0];
    if (!app) {
      const a = apps[0];
      throw new Error(apps.length === 1 || a.rel === '.' ? a.problem : `${a.problem} (in ${a.rel})`);
    }
    log(`Found ${app.name} in ${app.rel} (${app.framework === 'next' ? 'Next.js' : 'Vite'})\n`);

    const pm = packageManager(repoRoot);
    if (!fs.existsSync(path.join(repoRoot, 'node_modules'))) {
      step(`Installing with ${pm.name} (first time only, this can take a minute)`);
      await run(pm.cmd, pm.args, repoRoot, log);
    } else if (lockfileNewer(repoRoot)) {
      // The project's package list changed since the last install (a pull, a new dependency): bring it up to date.
      step(`Updating packages with ${pm.name} (the project’s package list changed)`);
      await run(pm.cmd, pm.args, repoRoot, log);
    }

    step('Starting the app with Tovi');
    const prev = projects.get(job.id);
    if (prev?.proc && prev.proc.exitCode === null) {
      job.url = prev.url;
    } else {
      job.url = await new Promise((resolve, reject) => {
        const proc = spawn(process.execPath, [RUNNER, app.dir], { env: process.env });
        let buf = '';
        const t = setTimeout(() => reject(new Error('The app didn’t start within 2 minutes.')), 120000);
        const on = (d) => {
          buf += d;
          log(String(d));
          const m = buf.match(/Local:\s+(http:\/\/localhost:\d+\/?)/);
          if (m) { const url = publicUrl(+m[1].match(/:(\d+)/)[1], '/__kerf/'); clearTimeout(t); projects.set(job.id, { proc, url, repoRoot, app: app.rel }); resolve(url); }
        };
        proc.stdout.on('data', on);
        proc.stderr.on('data', on);
        proc.on('close', (code) => { clearTimeout(t); reject(new Error(`The app stopped (exit ${code}). See the log.`)); });
      });
    }
    step('Ready');
  } catch (e) {
    job.error = e.message;
    log(`\n${e.message}\n`);
  }
  onUpdate(job);
  return job;
}

export function stopAll() {
  for (const p of projects.values()) p.proc?.kill();
}
