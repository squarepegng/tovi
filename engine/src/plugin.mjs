// The Vite plugin: tags elements while the app runs in dev, and exposes a
// small local API the Tovi editor calls to read and change source files.
import { cloudPort, publicUrl } from './cloud.mjs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { touchRecent } from './recent.mjs';
import { PROJECTS_DIR } from './project.mjs';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tagSource } from './ast.mjs';
import { checkRequest, readJson } from './guard.mjs';
import { logError, logEvent } from './log.mjs';

// Which part of Tovi a route belongs to, for the error log.
const AREA = (r) => (/^\/(ai|diagnose|images\/illustrate)/.test(r) ? 'ai' : r === '/pr' ? 'pr' : /^\/(edit|structure|undo|token|fonts|upload)$/.test(r) ? 'edit' : /^\/(restore|peek|unpeek|version|rename)$/.test(r) ? 'recovery' : /^\/(account|accounts)$/.test(r) ? 'github' : 'editor');
import { loadTheme } from './tailwind.mjs';
import { createEditor, KerfError } from './edit.mjs';
import { propose, diagnose, aiConfig, PROVIDERS, MODELS, listModels, checkKey } from './ai.mjs';
import { createSession } from './session.mjs';
import { readPerson, savePerson, avatarFor } from './person.mjs';
import { readPrefs, savePrefs } from './prefs.mjs';
import { createLibrary } from './library.mjs';
import { listTokens, tokenEdit } from './tokens.mjs';
import { googleFontFiles } from './fonts.mjs';
import { realShots, chromePath } from './shots.mjs';
import { sendZip } from './download.mjs';
import { searchPhotos, photoUsed, illustrate, envKey, saveEnv } from './images.mjs';

// Images (uploads, screenshots for the AI, design references) travel as base64, so the editor's cap is generous.
const BODY_LIMIT = 40 * 1024 * 1024;

const EDITOR = path.join(path.dirname(fileURLToPath(import.meta.url)), '../editor');
// This editor's own address for the start page's recent list (GitHub's forwarded https address in a codespace).
const editorUrl = (host) => { const p = cloudPort(host) ?? +(String(host || '').match(/:(\d+)$/) || [])[1]; return p ? publicUrl(p, '/__kerf/') : `http://${host}/__kerf/`; };
const ASSETS = { '/': ['index.html', 'text/html; charset=utf-8'], '/index.html': ['index.html', 'text/html; charset=utf-8'], '/editor.js': ['editor.js', 'text/javascript'], '/editor.css': ['editor.css', 'text/css'], '/desktop-only.js': ['desktop-only.js', 'text/javascript'], '/tovi-logo.png': ['assets/tovi-logo.png', 'image/png'] };
// Libraries the editor uses come from Tovi's own install (never a public CDN at runtime: this page can change code).
const require_ = createRequire(import.meta.url);
const VENDOR = { '/vendor/html-to-image.js': path.join(path.dirname(require_.resolve('html-to-image/package.json')), 'dist/html-to-image.js') };

// Tailwind loads tailwind.config with a plain require first. On newer Node versions that can load an ES-module
// config, which can never be reloaded, so edits Tovi makes to it (fonts, colour tokens) would only show after a
// restart. Sending Tailwind to its fallback loader (jiti) for config files keeps them reloadable: Tailwind clears
// that cache itself when the file changes.
(function liveTailwindConfig() {
  const Module = createRequire(import.meta.url)('node:module');
  if (Module._kerfLive) return;
  Module._kerfLive = true;
  const load = Module._load;
  Module._load = function (request, parent, ...rest) {
    if (/[\\/]tailwind\.config\.[cm]?[jt]s$/.test(request) && /[\\/]tailwindcss[\\/]/.test(parent?.filename || '')) throw new Error('Tovi: load tailwind.config with jiti so it can be reloaded');
    return load.call(this, request, parent, ...rest);
  };
})();

// Tovi for one web app: tags JSX so elements map back to source, and serves the editor and its API.
// Used by the Vite plugin below and by the Next.js runner.
export async function createKerf(webRoot) {
  let theme = await loadTheme(webRoot);
  // A token change in tailwind.config changes the theme Tovi reads.
  const setToken = async ({ name, hex, which = 'both', source = 'hand' }) => {
    const files = tokenEdit(webRoot, theme, name, hex, which);
    const r = editor.applyFiles(files, `token:${name}`, { token: { name, hex, which }, source }, { action: `Colour “${name}”${which === 'both' || which === 'all' ? '' : ` (${which})`} → ${String(hex).toUpperCase()}` });
    if ([...files.keys()].some((f) => /tailwind\.config/.test(f))) theme = await loadTheme(webRoot);
    return r;
  };
  const library = createLibrary(webRoot);
  const editor = createEditor(webRoot, () => theme, library);
  const session = createSession(webRoot, editor);
  // The designer's GitHub account (when this Mac is signed in), for their picture in the editor.
  let ghLogin = null;
  const readLogin = () => new Promise((ok) => execFile('gh', ['api', 'user', '--jq', '.login'], { timeout: 6000 }, (err, out) => { if (!err && /^[\w-]{1,40}$/.test(String(out).trim())) ghLogin = String(out).trim(); ok(ghLogin); }));
  readLogin();
  // GitHub accounts this Mac is signed in to (names only; tokens are dropped and never leave gh).
  const ghAccounts = () => new Promise((ok) => execFile('gh', ['auth', 'status', '--json', 'hosts'], { timeout: 6000 }, (err, out) => {
    try { ok((JSON.parse(String(out)).hosts['github.com'] || []).filter((a) => a.state === 'success' && /^[\w-]{1,40}$/.test(a.login)).map((a) => ({ login: a.login, active: !!a.active }))); } catch { ok([]); }
  }));
  const skip = /[\\/](node_modules|\.next|dist|build|out)[\\/]/;
  return {
    tag(code, file) {
      if (!/\.[jt]sx$/.test(file) || !file.startsWith(webRoot + path.sep) || skip.test(file.slice(webRoot.length))) return null;
      return tagSource(code, file, webRoot);
    },
    // req.url is relative to /__kerf.
    async handle(req, res) {
      const send = (status, body) => {
        res.statusCode = status;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(body));
      };
      // Only Tovi's own editor (and tools on this Mac) may use this API; see guard.mjs.
      const refused = checkRequest(req);
      if (refused) return send(403, { error: refused });
      try {
        const route = req.url.split('?')[0];
        if (req.method === 'GET' && ASSETS[route]) {
          // Opening the editor counts as opening the project (for the start page's recent list).
          if (route === '/' || route === '/index.html') touchRecent(webRoot, editorUrl(req.headers.host), PROJECTS_DIR);
          res.setHeader('Content-Type', ASSETS[route][1]);
          res.setHeader('Cache-Control', 'no-store');
          return res.end(fs.readFileSync(path.join(EDITOR, ASSETS[route][0]), /^image\//.test(ASSETS[route][1]) ? undefined : 'utf8'));
        }
        if (req.method === 'GET' && VENDOR[route]) {
          res.setHeader('Content-Type', 'text/javascript');
          res.setHeader('Cache-Control', 'max-age=86400');
          return res.end(fs.readFileSync(VENDOR[route], 'utf8'));
        }
        if (req.method === 'GET' && route === '/project') {
          const pkg = JSON.parse(fs.readFileSync(path.join(webRoot, 'package.json'), 'utf8'));
          const g = session.repoInfo();
          return send(200, { name: g.repo || pkg.name || path.basename(webRoot), branch: g.git ? g.branch : null, repo: g.repo, gh: g.gh, files: g.files || [], historyProblem: session.loadProblem() });
        }
        if (req.method === 'GET' && route === '/models') return send(200, await listModels(new URL(req.url, 'http://x').searchParams.get('provider')));
        if (req.method === 'GET' && route === '/prefs') return send(200, readPrefs());
        if (req.method === 'GET' && route === '/accounts') return send(200, await ghAccounts());
        if (req.method === 'GET' && route === '/person') return send(200, { name: readPerson(webRoot), login: ghLogin, avatar: avatarFor(ghLogin) });
        if (req.method === 'GET' && route === '/versions') return send(200, session.list());
        if (req.method === 'GET' && route === '/chat') return send(200, session.chat());
        if (req.method === 'GET' && route === '/comments') return send(200, { comments: session.comments() });
        // Which AI keys are saved (never the keys themselves), the chosen AI and its model.
        if (req.method === 'GET' && route === '/keys') {
          const c = aiConfig();
          return send(200, { anthropic: !!envKey('ANTHROPIC_API_KEY'), openai: !!envKey('OPENAI_API_KEY'), gemini: !!envKey('GEMINI_API_KEY'), unsplash: !!envKey('UNSPLASH_ACCESS_KEY'), provider: c.provider, model: c.model, models: MODELS, defaults: Object.fromEntries(Object.entries(PROVIDERS).map(([k, v]) => [k, { label: v.label, model: v.model }])) });
        }
        if (req.method === 'GET' && route === '/direction') { const d = session.direction(); return send(200, d ? { ...d, refs: d.refs.map(({ data, ...r }) => r) } : null); }
        if (req.method === 'GET' && route === '/images/photos') {
          const u = new URL(req.url, 'http://x').searchParams;
          return send(200, await searchPhotos(u.get('q'), u.get('orientation')));
        }
        if (req.method === 'GET' && route === '/icons/suggest') {
          const u = new URL(req.url, 'http://x').searchParams, lib = u.get('lib') || undefined;
          return send(200, { used: library.usedIcons(lib).slice(0, 36), similar: library.similarIcons(u.get('name'), lib) });
        }
        if (req.method === 'GET' && route === '/icons') return send(200, library.searchIcons(new URL(req.url, 'http://x').searchParams.get('q'), 80, new URL(req.url, 'http://x').searchParams.get('lib') || undefined));
        if (req.method === 'GET' && route === '/components') return send(200, [...library.componentList().values()].map((c) => ({ name: c.name, file: c.rel })).sort((a, b) => a.name.localeCompare(b.name)));
        if (req.method === 'GET' && route === '/uploads') return send(200, library.uploads());
        if (req.method === 'GET' && route === '/tokens') return send(200, listTokens(webRoot, theme));
        if (req.method === 'GET' && route === '/theme') return send(200, theme);
        if (req.method === 'GET' && route === '/changes') return send(200, editor.history.map(({ rel, loc, change, summary, at }) => ({ file: rel, loc, change, summary, at })));
        if (req.method !== 'POST') return send(404, { error: 'Not found' });
        const body = await readJson(req, BODY_LIMIT);
        if (route === '/keys' && req.method === 'POST') {
          const { provider, key } = body || {};
          const pr = PROVIDERS[provider];
          const k = String(key || '').trim();
          if (!pr) return send(400, { error: 'Pick Claude, OpenAI or Gemini.' });
          if (/[^\x21-\x7E]/.test(k)) return send(400, { error: 'That key has letters that only look right (from another alphabet). Copy it again straight from your provider’s key page.' });
          if (!/^\S{20,}$/.test(k)) return send(400, { error: `That does not look like a ${pr.label} key: it should be one long piece of text with no spaces.` });
          const chk = await checkKey(provider, k);
          if (chk.ok === false) return send(400, { error: chk.error });
          saveEnv(pr.keyName, k);
          return send(200, { ok: true, checked: chk.ok === true });
        }
        if (route === '/ai-config' && req.method === 'POST') {
          const provider = body?.provider, model = String(body?.model || '').trim();
          if (!PROVIDERS[provider]) return send(400, { error: 'Pick Claude, OpenAI or Gemini.' });
          if (model && !/^[\w.:/-]{2,80}$/.test(model)) return send(400, { error: 'That model name does not look right.' });
          saveEnv('AI_PROVIDER', provider);
          saveEnv('AI_MODEL', model || PROVIDERS[provider].model);
          return send(200, { ok: true });
        }
        if (route === '/chat') { session.setChat(body); return send(200, { ok: true }); }
        if (route === '/comments') return send(200, { comments: session.setComments(body.comments) });
        // A small picture of the app for its card on Tovi's start page (kept in .kerf/, never committed).
        if (route === '/thumb') {
          const d = String(body?.data || '');
          if (!/^[A-Za-z0-9+/=]{100,4000000}$/.test(d)) return send(400, { error: 'Not an image.' });
          fs.mkdirSync(path.join(webRoot, '.kerf'), { recursive: true });
          fs.writeFileSync(path.join(webRoot, '.kerf', 'thumb.jpg'), Buffer.from(d, 'base64'));
          return send(200, { ok: true });
        }
        if (route === '/direction') { const d = session.setDirection(body); return send(200, d ? { ...d, refs: d.refs.map(({ data, ...r }) => r) } : null); }
        // Every change is saved to .kerf/ so a restart keeps undo, versions and chat.
        const s0 = send;
        const send2 = (status, b) => { if (status === 200 && route !== '/inspect' && route !== '/ai' && !session.save() && b && typeof b === 'object' && !Array.isArray(b)) b = { ...b, saveError: session.saveError() }; return s0(status, b); };
        if (typeof body?._page === 'string') editor.setPage(body._page);
        const writes = ['/edit', '/undo', '/ai/apply', '/structure'];
        if (writes.includes(route) && session.isPeeking()) return send(409, { error: 'You’re looking at an earlier version. Close it to keep editing.' });
        // During a hand off the files briefly hold their earlier versions (for the "before" pictures): no edits then.
        const fileWrites = [...writes, '/token', '/fonts', '/restore', '/peek', '/unpeek', '/upload'];
        if (fileWrites.includes(route) && session.busy()) return send(409, { error: 'Tovi is handing off your changes. Try again in a moment.' });
        if (route === '/person') return send(200, { name: savePerson(body?.name) });
        // Switch which GitHub account this Mac uses (gh auth switch): only to an account already signed in.
        if (route === '/account') {
          const login = String(body?.login || '');
          if (!(await ghAccounts()).some((a) => a.login === login)) return send(400, { error: 'That account isn’t signed in on this Mac.' });
          const err = await new Promise((ok) => execFile('gh', ['auth', 'switch', '-h', 'github.com', '-u', login], { timeout: 10000 }, ok));
          if (err) return send(500, { error: 'GitHub couldn’t switch accounts.' });
          await readLogin();
          return send(200, { name: readPerson(webRoot), login: ghLogin, avatar: avatarFor(ghLogin) });
        }
        // Add a Google Font to the project (one undoable change across index.html and tailwind.config).
        if (route === '/fonts') {
          const f = await googleFontFiles(webRoot, theme, body?.family, body?.category);
          if (f.files.size) {
            const sum = { added: [], removed: [], changes: [], offScale: [], text: null, props: [], labels: [`Added font “${f.family}”`] };
            editor.applyFiles(f.files, `font:${f.key}`, { font: { family: f.family, key: f.key }, source: 'hand', name: `Font “${f.family}”` }, sum);
            theme = await loadTheme(webRoot);
          }
          return send2(200, { key: f.key, family: f.family, added: f.files.size > 0 });
        }
        if (route === '/prefs') return send(200, savePrefs(body || {}));
        if (route === '/version') return send2(200, session.snapshot(body || {}));
        if (route === '/rename') return send2(200, session.rename(Number(body.n), body.name));
        if (route === '/restore') return send2(200, session.restore(Number(body.n)));
        if (route === '/peek') return send2(200, session.peekBefore(Number(body.n)));
        if (route === '/unpeek') return send2(200, session.unpeek());
        if (route === '/pr') return send2(200, await session.pullRequest({ ...body, origin: `http://${req.headers.host}` }));
        // The project as a .zip with every edit in it. A POST (with JSON), so another website can't start one.
        if (route === '/download') return sendZip(webRoot, res);
        if (route === '/inspect') return send(200, editor.describe(body.loc, body.dom));
        // Edit values are numbers, words or lists, never objects: anything else would end up as nonsense classes.
        if ((route === '/edit' || route === '/ai/apply') && [body, ...(body.edits || [])].some((e) => (e?.ops || []).some((o) => !o || typeof o.prop !== 'string' || (o.value && typeof o.value === 'object' && !Array.isArray(o.value))))) return send(400, { error: 'That change has a value Tovi can’t use.' });
        if (route === '/edit') return send2(200, editor.edit(body.loc, { ops: body.ops, text: body.text, props: body.props, propText: body.propText, cva: body.cva, bp: body.bp, dom: body.dom, scope: body.scope, target: body.target, name: body.name }));
        if (route === '/undo') return send2(200, editor.undo());
        if (route === '/token') return send2(200, await setToken(body));
        if (route === '/images/photo-used') return send(200, await photoUsed(body.download));
        if (route === '/images/illustrate') {
          // The project's own colours (for the theme on screen) and its design direction steer the drawing.
          let palette = [];
          try { palette = listTokens(webRoot, theme).map((t) => ({ name: t.name, hex: (t.values.find((v) => v.theme === (body.theme || 'light')) || t.values[0]).hex })); } catch {}
          const d = session.direction();
          const PRESET = { calm: 'calm and precise', warm: 'warm and editorial', bold: 'bold and playful', minimal: 'minimal' };
          return send(200, await illustrate({ prompt: body.prompt, width: body.width, height: body.height, count: body.count, palette, direction: d ? [PRESET[d.preset], d.text].filter(Boolean).join('; ') : '' }));
        }
        if (route === '/structure') return send2(200, editor.structure(body.loc, body.op, 'hand', body.name));
        if (route === '/upload') {
          try { return send(200, library.saveUpload(body.name, body.data)); } catch (e) { throw new KerfError(e.message); }
        }
        // Real screenshots from a hidden Chrome: the whole page and/or chosen elements (e.g. each section).
        if (route === '/shots') {
          if (!chromePath()) return send(200, { available: false });
          const r = await realShots({ origin: `http://${req.headers.host}`, path: body?.path || '/', width: body?.width, height: body?.height, theme: body?.theme, locs: Array.isArray(body?.locs) ? body.locs : [], full: !!body?.full }).catch((e) => { console.error('Tovi: screenshot failed', e.message); return null; });
          return send(200, r ? { available: true, ...r } : { available: false });
        }
        // A design review of the screen (or the selection): findings pinned to elements, shown as Tovi's notes.
        if (route === '/diagnose') {
          const targets = (body.targets || []).slice(0, 80).map((t) => { try { const d = editor.describe(t.loc, t.dom); return { ...t, tag: d.tag, file: d.file, classes: d.classes, classKind: d.classKind, sources: d.sources, textEditable: d.text.editable }; } catch { return null; } }).filter(Boolean);
          return send(200, await diagnose({ targets, screen: body.screen, focus: body.focus, context: body.context, scope: body.scope }, theme));
        }
        if (route === '/ai') {
          // Add what only the source knows: real tag, classes, whether text is editable.
          const targets = (body.targets || []).slice(0, 80).map((t) => {
            try {
              const d = editor.describe(t.loc, t.dom);
              return { ...t, tag: d.tag, file: d.file, snippet: d.snippet, classes: d.classes, classKind: d.classKind, classReason: d.classReason, sources: d.sources, sourceTargets: d.targets, merge: d.merge, textEditable: d.text.editable, text: d.text.editable ? d.text.value : t.text, props: d.props, lib: d.lib };
            } catch {
              return null;
            }
          }).filter(Boolean);
          let tokens = [];
          try { tokens = listTokens(webRoot, theme); } catch {}
          return send(200, await propose({ request: body.request, targets, history: body.history, images: body.images, tokens, webRoot, screen: body.screen, focus: body.focus, light: !!body.light, fast: !!body.fast, context: body.context, mode: body.mode, direction: session.direction() }, theme, library));
        }
        if (route === '/ai/apply') {
          // Everything one apply writes (styles, structure, code, tokens) belongs to its batch: one undo.
          const h0 = editor.history.length;
          const tagBatch = () => { if (body.batch) for (const h of editor.history.slice(h0)) h.change = { ...(h.change || {}), batch: String(body.batch) }; };
          // Apply from the bottom of each file up, structure last per element, so positions stay valid.
          const lineOf = (e) => Number(String(e.loc).split(':').slice(-2)[0]) || 0;
          const rank = (e) => (!e.structure ? 0 : e.structure.type === 'delete' ? 2 : 1);
          // "Add the new one, delete the old one" on the same element is a replace: do it in one step.
          let edits = (body.edits || []).slice();
          for (const del of edits.filter((e) => e.structure?.type === 'delete')) {
            const ins = edits.find((e) => e.loc === del.loc && e.structure?.type === 'insert' && e.structure.position !== 'inside');
            if (ins) { ins.structure = { type: 'replace', jsx: ins.structure.jsx }; edits = edits.filter((e) => e !== del); }
          }
          // Code changes and colour tokens go last: they can touch files other edits point into.
          const late = edits.filter((e) => e.structure?.type === 'code' || e.structure?.type === 'token');
          edits = edits.filter((e) => !late.includes(e));
          // Style edits never move lines: do them top-down so parents get their layout before children.
          // Structural edits do move lines: do them bottom-up per file, deletes last.
          const file = (e) => String(e.loc).split(':')[0];
          const ordered = edits.sort((a, b) => (!!a.structure - !!b.structure) || (!a.structure ? file(a).localeCompare(file(b)) || lineOf(a) - lineOf(b) : file(a).localeCompare(file(b)) || lineOf(b) - lineOf(a) || rank(a) - rank(b)));
          // Groups run first so the new frames exist; elements they move are followed by later edits.
          const groups = ordered.filter((e) => e.structure?.type === 'group');
          const final = [...groups, ...ordered.filter((e) => e.structure?.type !== 'group')];
          const remap = new Map();
          const shifts = [];
          const results = final.map((e) => {
            let loc = remap.get(e.loc) || e.loc;
            if (!remap.has(e.loc)) for (const sh of shifts) {
              const m = loc.match(/^(.+):(\d+):(\d+)$/);
              if (m && m[1] === sh.file && +m[2] > sh.after) loc = `${m[1]}:${+m[2] + sh.delta}:${m[3]}`;
            }
            e = { ...e, loc };
            try {
              if (e.structure) {
                const r = editor.structure(e.loc, e.structure, 'ai', e.name);
                for (const [a, b] of r.moved || []) remap.set(a, b);
                if (r.shift) shifts.push(r.shift);
                return { loc: e.loc, ok: true, ...r };
              }
              return { loc: e.loc, ok: true, ...editor.edit(e.loc, { ops: e.ops, text: e.text || undefined, props: e.props, bp: e.bp, dom: e.dom, target: e.target, source: body.batch ? 'hand' : 'ai', name: e.name, ...(body.batch ? { batch: String(body.batch) } : {}) }) };
            } catch (err) {
              return { loc: e.loc, ok: false, error: err.message };
            }
          });
          for (const e of late) {
            try {
              const st = e.structure;
              const r = st.type === 'token' ? await setToken({ name: st.name, hex: st.hex, which: st.which, source: 'ai' }) : editor.code(st.file, st.find, st.replace, { source: 'ai', name: e.name, label: e.why ? `Code: ${e.why}` : null });
              results.push({ loc: e.loc, ok: true, ...r });
            } catch (err) {
              results.push({ loc: e.loc, ok: false, error: err.message });
            }
          }
          tagBatch();
          return send2(200, { results, n: editor.history.length });
        }
        return send(404, { error: 'Not found' });
      } catch (e) {
        // Every failure is logged with an ID (secrets removed). Explained problems keep their plain message;
        // unexpected ones say what to do and quote the ID, so a report can be matched to the log.
        const route = req.url.split('?')[0];
        const id = logError(AREA(route), e, { route });
        if (e instanceof KerfError || e.status) return send(e instanceof KerfError ? 422 : e.status, { error: e.message, id });
        send(500, { error: `Something went wrong in Tovi (${id}). Try again; if it keeps happening, use Report a problem in Help.`, id });
      }
    },
  };
}

export default function kerf() {
  let k;
  return {
    name: 'kerf',
    apply: 'serve',
    enforce: 'pre',
    async configResolved(config) {
      k = await createKerf(config.root);
    },
    transform(code, id) {
      return k.tag(code, id.split('?')[0]);
    },
    configureServer(server) {
      server.middlewares.use('/__kerf', (req, res) => k.handle(req, res));
    },
  };
}
