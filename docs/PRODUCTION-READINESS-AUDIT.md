# Tovi production-readiness audit

**Date:** 2026-11-16 · **Branch audited:** `kerf/chat-context` (`8bb649f`), working branch `kerf/production-readiness`
**Update:** all P0 items below are fixed and verified; see `docs/PRODUCTION-IMPLEMENTATION-REPORT.md`. Statuses here are the state *before* that work.
**Auditor's stance:** senior engineer / security / tech lead. Nothing is marked COMPLETE because a screen exists; each status says how it was checked.

---

## 0. The short version (for Tobi)

Tovi's core idea works: I made real edits through the engine on a throwaway copy of Northfold, the code changed exactly as a developer would write it, undo refused to overwrite a file changed outside Tovi, and the 55 engine tests pass.

But it is **not safe to put in a tester's hands yet**, for four reasons I proved on a copy, not guessed:

1. **Any website a tester visits can control Tovi.** Tovi's local servers accept commands from any web page. I sent a command from a fake "evil" website and it rewrote the app's `vite.config.js`, which runs as a program the next time Tovi opens the project. The same hole lets a web page make Tovi download and install any GitHub repo (installing runs that repo's scripts), or swap the AI key for someone else's. The start page also listens on the office Wi-Fi, not just the Mac.
2. **A crash can wipe all of a project's history.** The history file is rewritten in place on every edit (Stratemark's is 6.4 MB). If Tovi stops halfway through writing it, the next start finds a broken file and silently replaces it with an empty one. I reproduced this.
3. **Hand off can ship a developer's unfinished work.** If a developer has unsaved-to-git changes in a file Tovi also edited, Hand off commits both into the pull request. I reproduced this ("DEV-WIP" text ended up in the PR commit).
4. **The website's invite form throws emails away** while telling people "You're on the list."

None of these needs a redesign. Each is a contained engineering fix. **My recommendation: fix the P0 list in section 3 first (about a day or two of work), then build the one-step install.** Accounts and billing need a hosted backend Tovi doesn't have yet; section 4 has my recommendation for you to decide on.

**Verdict today:** not ready for private beta. After P0 + P1 (install, Tailwind v4, error reports): ready for a **private beta** with hand-picked testers. Paid beta needs P2 (backend, billing). Public launch needs P2 + P3 + verified OpenAI/Gemini.

---

## 1. How this was checked

| Method | What |
|---|---|
| Read the code | All of `engine/bin`, `engine/src`, the API layer of `engine/editor/editor.js`, `website/` |
| Tests | `cd engine && npm test` → 55/55 pass (engine edits, tagging, structure, tokens, PR pictures) |
| Live probes | Start page on a spare port with a scratch `HOME`; Northfold **copy** in the scratchpad, run with `bin/kerf.mjs`, its `origin` pointed at a local bare repo so nothing reached GitHub |
| Attack probes | `curl` requests pretending to come from `https://evil.example` (`Origin`), and with a foreign `Host` header (DNS rebinding) |
| Data-loss probes | Truncated `session.json` loaded by `createSession`; developer edit + Tovi edit in the same file, then Hand off |
| Dependencies | `npm audit --omit=dev` |
| Not done | Clean-machine install, Windows, real Next.js/Turbopack project, real AI calls (cost), real GitHub PR (needs your OK) |

Status words: **COMPLETE** (verified working) · **INCOMPLETE** (works partly) · **MISSING** · **BROKEN** (verified failing or unsafe) · **UNVERIFIED** (exists, not proven) · **NOT REQUIRED FOR LAUNCH**.

---

## 2. Proven problems (evidence)

| # | Problem | Evidence | Severity |
|---|---|---|---|
| S1 | **Cross-site requests accepted by the editor API** (`/__kerf/*`). Bodies are parsed as JSON whatever the `Content-Type`, and `Origin` is never checked, so a `text/plain` form post from any site gets through (no CORS preflight). | `POST /__kerf/ai/apply` from `Origin: https://evil.example` with a `code` edit → `vite.config.js` rewritten (`"ok":true`). Same for `/__kerf/keys` (replace the AI key), `/__kerf/edit`, `/__kerf/pr`. | Critical (code execution on next start, key theft) |
| S2 | **Cross-site requests accepted by the start page** (`:4100/api/*`). | `POST /api/me` from evil origin → `~/Kerf/person.json` changed. `POST /api/open` from evil origin reaches the clone-and-install logic → a page can make Tovi clone any public repo and run its install scripts. | Critical (remote code execution) |
| S3 | **Start page listens on every network interface.** | `lsof` → `TCP *:4100`, also on Tobi's running copy. Anyone on the same Wi-Fi can call `/api/open`. | Critical |
| S4 | **No Host check (DNS rebinding).** | `GET /api/key-status` and `GET /__kerf/keys` answer with `Host: evil.example`. A rebinding page could read chat, design direction, tokens and which keys exist. | High |
| S5 | **AI "code" edits can rewrite config files** (`vite.config.*`, `tailwind.config.*`, `postcss.config.*`, `next.config.*`). These run in Node, so a bad or injected edit becomes code execution. Symlinked `.css`/`.js` files are followed outside the project (`path.resolve`, no `realpath`). | `editor.code()` allow-list is "any `.js/.ts/.css` under the app". Proven via S1. | High |
| S6 | **Untrusted repos run install scripts with no warning**, and `packageManager` in the repo's `package.json` picks what `npx -y` downloads and runs (`pnpm@<anything>`). `npx -y yarn` / `pnpm@latest` are unpinned. | `project.mjs packageManager()` | High (same trust as running the repo, but users aren't told) |
| S7 | **One malformed request kills the start page.** Bad JSON throws inside the async handler; Node 20 exits on the unhandled rejection. Any website can trigger it (S2). | `curl -X POST --data 'not json' :4190/api/me` → connection dropped, process gone (`Node.js v20.20.2` in the log). | High (availability) |
| D1 | **History wiped after a crash mid-save.** `session.json` is written in place; a truncated file fails to parse, `load()` returns silently and the next `save()` writes an empty history. | Script: truncated file → `history after load: 0`, file rewritten empty. Stratemark's file is 6.4 MB and rewritten on every edit. | Critical (data loss) |
| D2 | **Hand off commits a developer's unrelated changes** in files Tovi touched (`git add -- <file>` takes the whole working file). | Copy: dev added "DEV-WIP" to `Hero.jsx`, Tovi changed padding in the same file, Hand off → commit contains "DEV-WIP". | Critical (wrong code shipped) |
| D3 | **PR pictures temporarily write old file contents into the real files** with no crash marker and no edit lock. A crash during pictures leaves files reverted; an edit made during the ~5–20 s window lands on old content and is then overwritten. | `session.mjs takePictures()` | High |
| D4 | `save()` swallows every error (`catch {}`), so a full disk or permission problem silently stops saving history. | `session.mjs` | Medium |
| D5 | On load, history entries whose file no longer exists are dropped, which shifts the version indices (`from`/`to`) for every later entry. | `session.mjs load()` | Medium |
| W1 | **Invite form discards emails** and says "Thanks. You're on the list." | `website/site.js:255` | High (lost leads, misleading) |
| X1 | The editor loads `html-to-image` from unpkg at runtime, with no integrity hash, into the page that can rewrite the user's code. | `editor.js:2837` | Medium (supply chain) |
| X2 | 9 high-severity advisories, all in puppeteer-core's sub-dependencies (`basic-ftp`, `extract-zip`, `zod` inside `chromium-bidi`). Tovi never uses FTP or zip download, so practical risk is low. | `npm audit --omit=dev` | Low |

---

## 3. Requirements audit

Priority: **P0** security / data loss / broken core · **P1** install, onboarding, compatibility, errors, tests, AI reliability · **P2** accounts, billing, cost · **P3** website, legal, downloads · **P4** later.

### A. Reliability and data protection

| Feature | Status | Current implementation (files) | What's missing | Recommended implementation | Pri | How it will be tested |
|---|---|---|---|---|---|---|
| Recovery checkpoints before destructive ops | INCOMPLETE | Every edit stores full `before`/`after` per file in history (`edit.mjs record()`); restore and peek use it (`session.mjs`) | No checkpoint before PR pictures, restore-many, or hand-off git operations; no snapshot of files before a batch | A `pending` marker in `session.json` written before any multi-file write (pictures, peek, restore, AI batch) listing files + intended content; cleared after. Same history file, no new system | P0 | Unit: simulate crash between mark and clear, reload, files restored |
| Crash recovery for interrupted sessions | INCOMPLETE | Peek is recovered on load (`session.mjs load()`) | Pictures (D3) not recovered; corrupt file wipes history (D1) | Atomic write (temp file + rename) + keep `session.json.bak`; on parse failure, move the bad file aside (`session.corrupt-<time>.json`), load the backup, never overwrite; recover `pending` marker | P0 | Unit: truncated file → history survives from backup; corrupt file kept |
| Reliable persistence of edits and history | BROKEN | `session.mjs save()` | D1, D4, D5 | As above; `save()` reports failure to the editor (a toast "Tovi couldn't save history: …") and logs it with an error ID; keep entries with missing files but mark them `missing` instead of dropping | P0 | Unit: read-only `.kerf` → error surfaces; missing file keeps indices |
| Validation after each AST change | COMPLETE | Strict re-parse after every class/text/structure/code edit (`edit.mjs`, `structure.mjs`, `sources.mjs`); refuses dynamic classes | — | Keep | — | Existing tests (55) |
| Build validation | INCOMPLETE | Vite build check at Hand off only, only blocks if the error names a changed file (`session.mjs buildCheck()`) | Next.js not checked; no TypeScript type check | Add `next build` equivalent is too slow; instead run `tsc --noEmit -p` when a `tsconfig.json` exists, scoped to blocking only on changed files, with a timeout; Next: parse check + dev overlay check | P1 | Copy with a type error in a changed file → hand off blocked with a plain message |
| Detect unintended changes to shared components | INCOMPLETE | Reach choices ("Only this one / All ghost / Every Button") for cva and style tables; rule prompt in the editor | No "used in N places" count before editing a component file directly | P4 per brief (2.4). For now: when an edit's file is imported by ≥2 other files, include "Also used in N files" in the change summary | P4 | Unit on Northfold's `Button` |
| Detect external file edits and git conflicts | INCOMPLETE | Undo/restore refuse when a file changed outside Tovi (`edit.mjs undo()`) — verified in code | Editing does not warn when the file changed on disk since the editor last read it (the next edit simply builds on the new content, which is fine); Hand off does not detect merge conflicts or a branch that moved | Covered by D2 fix (3-way merge per file at Hand off, conflict → plain message naming the file) | P0 | Copy: dev edit + Tovi edit same line → hand off blocked with file name |
| Safe rollback when an edit breaks the app | INCOMPLETE | Editor auto-undoes an AI code edit if the Vite error overlay appears (`editor.js:3906`) | Next.js overlay not detected; hand edits that break runtime aren't caught | Detect Next's `nextjs-portal` error overlay too; same auto-undo | P1 | Copy of a Next sample: inject breaking code edit → undone |
| Never overwrite unrelated developer changes | BROKEN | Undo is safe; Hand off is not (D2) | — | Hand off commits only Tovi's change per file: 3-way merge (`git merge-file`) of *base = file before Tovi's fresh edits*, *ours = HEAD version*, *theirs = Tovi's latest after*; stage the result with `git update-index --cacheinfo`; working-copy developer edits stay uncommitted | P0 | Copy: reproduce D2 → commit has Tovi's change only, "DEV-WIP" still in working copy |
| Clear errors with recovery steps | INCOMPLETE | Many plain-language `KerfError` messages (push, build, parse) | No error IDs, generic 500s show raw messages, nothing logged to a file | See F | P1 | — |
| One predictable edit lifecycle | INCOMPLETE | target (loc) → apply → validate (parse) → present → undo exist | Impact and checkpoint steps are implicit; AI batches apply partially (some edits ok, others fail) with no batch rollback | `/ai/apply`: if any edit in a batch fails validation, roll the whole batch back (undo to `h0`) unless the designer chose "keep what worked"; document the lifecycle in HANDOFF | P1 | Unit: batch with one bad edit → no files changed |

### B. Security and privacy

| Feature | Status | Current implementation (files) | What's missing | Recommended implementation | Pri | How it will be tested |
|---|---|---|---|---|---|---|
| Local API authentication and authorisation | BROKEN | None (`plugin.mjs handle()`, `kerf-home.mjs`) | S1–S4 | One shared guard (`src/guard.mjs`) used by both servers: (1) Host must be `localhost`/`127.0.0.1`/`[::1]` (+port); (2) POST/PUT/DELETE must have `Content-Type: application/json` (forces a CORS preflight that Tovi never approves); (3) `Origin`, when sent, must be the server's own local origin; (4) `Sec-Fetch-Site: cross-site` refused. Start page binds to `127.0.0.1`; the Vite runner forces `server.host = 'localhost'`. A per-launch secret token is recommended for the Mac app (the shell can pass it), not needed while browsers are the only client | P0 | Tests: evil Origin / text/plain / foreign Host → 403; editor's own requests → 200; live curl probes repeated |
| CSRF and cross-origin protection | BROKEN | — | As above | As above | P0 | As above |
| Project folder boundaries, path traversal | INCOMPLETE | `parseLoc` limits to `.jsx/.tsx` under the app; `code()` limits to app files; upload names sanitised — verified with `../../` probes (refused) | Symlinks followed outside the project; config files writable (S5) | `realpath` both the file and the app root before comparing; deny-list config files (`*.config.*`, `.env*`, `package.json`, lockfiles) for `code()` edits | P0 | Unit: symlinked `.css` to outside → refused; `vite.config.js` code edit → refused |
| Safe process execution | INCOMPLETE | `spawn`/`execFile` with argument arrays, no shell — good | `npx -y` unpinned tools; repo-controlled `packageManager` spec passed to `npx` | Validate `packageManager` as `pnpm@<semver>` / `yarn@<semver>` only; pin fallbacks (`pnpm@9`, `yarn@1`) | P0 | Unit: `pnpm@npm:evil` → falls back to pinned |
| Untrusted repos and install scripts | MISSING | Installs run lifecycle scripts silently | No warning, no consent | Before the first install of a repo the designer doesn't own (GitHub owner ≠ signed-in account/orgs), show "This project will run its own setup scripts on your Mac. Only open projects you trust." with Continue / Cancel. Offer `--ignore-scripts` only as an advanced retry (many apps need scripts) | P1 | Start page: unknown owner → confirmation step |
| GitHub credential storage | COMPLETE | Tovi never stores GitHub tokens; `gh` keeps them in the macOS keychain; `accounts` returns logins only — verified in code | — | Keep | — | Code review |
| API key protection | INCOMPLETE | Keys in `engine/.env`, mode 600, never returned by APIs — verified | Keys sit inside the app folder (lost/overwritten on update, readable by anything running as the user); writable cross-site (S1) | P0: guard fixes cross-site writes. P1: move to macOS Keychain via `security add-generic-password` when packaging the Mac app; keep `.env` as fallback | P1 | Settings save/read on a scratch HOME |
| No secrets in logs | INCOMPLETE | AI errors log status + message only | Install logs (`job.log`) echo whatever `npm`/`git` print (can include tokens in URLs); no redaction | A `redact()` in the logger: strips `sk-…`, `ghp_…`, `gho_…`, `AIza…`, `Bearer …`, `https://user:pass@` | P1 | Unit: redact samples |
| Sensitive data in screenshots | INCOMPLETE | Screenshots go to the AI and to PR pictures | No notice; PR pictures are pushed to the repo (visible to anyone with repo access, including signed-in data on screen) | Hand off dialog: "Pictures show the screens as you see them; anyone who can see the repo can see them" + a "Don't attach pictures" toggle; never take pictures with a signed-in session until 1.2 has an explicit setting | P1 | UI check |
| AI data transmission and privacy disclosures | MISSING | Screenshots, code snippets and chat go to the chosen AI provider | No disclosure in-product or on the website | First AI use: one-line notice "Tovi sends the selected code, a picture of the screen and your request to <provider>"; privacy page lists providers | P1 (in-app), P3 (page) | UI check |
| Deleting session and project data | INCOMPLETE | "Remove from list" hides a card; files untouched | No way to delete Tovi's copy, `.kerf` history or chat | Card menu "Delete Tovi's copy…" (only for `~/Kerf/projects/*`, confirm with project name, refuses if unsent changes exist) and "Clear history" in the editor (confirm) | P1 | Scratch HOME: delete → folder gone, unsent-edits guard works |
| Dependency vulnerabilities | INCOMPLETE | — | 9 high (all puppeteer sub-deps, X2); runtime CDN script (X1) | `overrides` for patched `zod`/`basic-ftp` if compatible; vendor `html-to-image` into `editor/vendor/` | P1 (X1 P0-lite) | `npm audit`; editor loads offline |

### C. Install and onboarding

| Feature | Status | Current implementation (files) | What's missing | Recommended implementation | Pri | How it will be tested |
|---|---|---|---|---|---|---|
| Clean-machine install | UNVERIFIED | `npm install` in `engine/`, `node bin/kerf-home.mjs` | Needs Node 20+, git, gh, Chrome already present; never tested on a clean Mac | One-step installer (below) | P1 | Fresh macOS user account |
| Node, git, `gh` detection | MISSING | `gh` errors handled late (at Hand off) | No up-front check | `GET /api/doctor`: Node version, git, gh + auth state, Chrome, disk space; start page shows a checklist with fix buttons | P1 | Unit with PATH stripped |
| Private repo access | UNVERIFIED | `git clone https://github.com/…` uses git's credential helper (gh sets it up) | If gh isn't the credential helper, clone prompts in a hidden terminal and hangs until timeout | Clone via `gh repo clone` when gh is signed in; set `GIT_TERMINAL_PROMPT=0` so failures are immediate and explained | P1 | Private test repo (with OK) |
| Dependency install | INCOMPLETE | npm/pnpm/yarn detection (`project.mjs`) — Northfold works | Bun not handled; no retry on network failure; install only if `node_modules` missing at root (stale installs never refreshed) | Detect `bun.lockb`; plain retry button; re-install when lockfile is newer than `node_modules` | P1 | Copies with each lockfile |
| Framework detection | COMPLETE (for what's supported) | `appProblem()` plain reasons — verified on Northfold | v4, Turbopack (see D) | — | — | Unit tests to add |
| Startup | INCOMPLETE | Waits for "Local:" in output, 2-minute timeout | Port conflicts surface as raw logs | Clear message per common failure (port in use, missing env vars) | P1 | Copies |
| Compatibility report | MISSING | One reason string | Users don't see what works and what doesn't | Show the `apps` list with ✓/✗ and reasons (data already in `job.apps`) | P1 | Monorepo copy |
| Progress indicators | COMPLETE | Steps + spinner + technical details on the start page | — | — | — | Manual |
| Recoverable failures | INCOMPLETE | "Try again" re-runs everything | A failed clone leaves a half folder that later counts as "your copy" | Clone into a temp folder, rename when done | P1 | Kill during clone → retry works |
| One-step install (1.1) | MISSING | — | Everything | Recommended: **signed Mac app** (small native shell around today's engine, bundling Node) + `curl` script fallback for developers. Steps: download → GitHub sign-in (`gh auth login --web`, on GitHub's own page) → pick a repo from your list → prepare → edit. Needs Apple Developer account for signing (founder action) | P1 | Fresh user account |
| Guided first edit | MISSING (decided Later as 2.9) | — | — | Light 3-step coach marks: select → change → Hand off; dismissible, once | P1 (light) | Manual |

### D. Compatibility

| Feature | Status | Current | What's missing | Recommended | Pri | Test |
|---|---|---|---|---|---|---|
| Tailwind v4 (1.7) | MISSING | Refused with a plain message (`project.mjs`) | CSS-first theme reader (`@theme`, `@import "tailwindcss"`), v4 class names (`shadow-xs`, `rounded-xs`, opacity via `/`), `@tailwindcss/vite` plugin order | New reader in `tailwind.mjs` (parse `@theme` blocks with PostCSS-free scan of CSS variables), version-aware class map | P1 | v4 sample app copy + unit tests |
| Next.js with Turbopack | BROKEN/UNVERIFIED | Runner uses webpack loader (`kerf-next.mjs`) | Next 15 with `--turbopack` and Next 16 (Turbopack default) get no tags | Turbopack supports webpack loaders via `turbopack.rules`; add the loader there; force webpack where unsupported with a plain note | P1 | Next 15/16 sample copies |
| TypeScript | INCOMPLETE | Parses TS/TSX — tests cover `.tsx` | No type check at hand off | `tsc --noEmit` at hand off (A) | P1 | — |
| Monorepo reliability | UNVERIFIED | `findApps()` 3 levels deep; installs at repo root | Picks the first openable app silently; workspace packages (`packages/ui`) are outside `webRoot`, so shared UI can't be edited | App picker when >1; allow edits in workspace packages linked from the app (realpath inside repo root) | P1 | Stratemark-shaped copy |
| shadcn/ui | INCOMPLETE | cva variants, `cn()` merging, CSS-variable tokens — tests | shadcn on Tailwind v4 (new default) | Comes with v4 | P1 | shadcn v4 sample |

### E. AI (`engine/src/ai.mjs`)

| Feature | Status | Current | What's missing | Recommended | Pri | Test |
|---|---|---|---|---|---|---|
| Token and component awareness | COMPLETE | Tokens, theme summary, component library passed in (`ai.mjs themeSummary/libSummary`) | — | — | — | Code review |
| Selection vs whole-screen context | UNVERIFIED | Chip on `kerf/chat-context` | Not tested with a real call | One cheap Haiku probe each way | P1 | 2 calls |
| Clear explanations | COMPLETE | One-sentence approach + reach rule in SYSTEM | — | — | — | — |
| Reliable structured output | INCOMPLETE | Zod schema via `betaZodOutputFormat`; schema limits handled | No schema-limit regression test (it broke before) | Offline test that the compiled JSON schema stays ≤16 nullable/union fields | P1 | Unit, no API call |
| Validation and automatic rollback | INCOMPLETE | Per-edit validation; auto-undo of code edits on Vite overlay | Partial batches (A); Next overlay | Batch rollback (A) | P1 | Unit |
| Ambiguous requests | COMPLETE | "Try instead" / "Choose: a \| b \| c" parsed from last line | — | — | — | Existing |
| Consistent Apply/Discard | UNVERIFIED | Amber proposals | `/ai/apply` accepts any edits, not only proposed ones | Server keeps the last proposal per batch id; apply only edits from it (also closes S1-style misuse) | P1 | Unit |
| Usage and cost tracking | MISSING | Usage returned per call, then dropped | No record, no totals | Append `{at, provider, model, input, output, cache, costUSD}` to `~/Kerf/usage.jsonl`; price table per model; Settings shows this month | P1 (local), P2 (per user, server) | Unit |
| OpenAI / Gemini | UNVERIFIED (Gemini 400s) | Wired | Decided: Claude only for beta | Leave visible but labelled "not tested yet" or hide until 1.8 | P1 (label) | — |

### F. Error reporting (1.4)

| Feature | Status | Current | What's missing | Recommended | Pri | Test |
|---|---|---|---|---|---|---|
| Structured logs with error IDs | MISSING | `console.error` in a few places | Everything | `src/log.mjs`: JSON lines to `~/Kerf/logs/tovi-YYYY-MM-DD.log`, error ID like `TV-7K3Q9`, area (`setup/startup/edit/ai/build/github/pr/recovery`), redacted | P1 | Unit |
| Friendly messages | INCOMPLETE | Many plain `KerfError`s | 500s show raw text | 500s become "Something went wrong (TV-…)" + "Report a problem" | P1 | Unit |
| Opt-in diagnostic reports | MISSING | — | — | "Report a problem": shows exactly what will be sent (error IDs, versions, OS, framework, last 50 log lines redacted; never source code, keys, screenshots unless ticked) → saved as a file and, when a report endpoint exists, sent | P1 (local file), P2 (sending) | Unit: report contains no code or keys |
| Environment info | MISSING | `/api/about` version only | — | Part of `/api/doctor` | P1 | — |
| A place for Tobi to review reports | MISSING | GitHub issues link | — | Short term: report opens a pre-filled GitHub issue (no backend). Long term: backend admin | P1 / P2 | — |
| Coverage of failure areas | MISSING | — | — | Wrap every route with the logger's area | P1 | — |

### G. Editor quality

| Feature | Status | Current | What's missing | Recommended | Pri | Test |
|---|---|---|---|---|---|---|
| Keyboard and screen-reader basics | INCOMPLETE | Many `aria-label`s, Escape handling, shortcuts | Not audited end to end; menus lack arrow-key navigation; dialogs: focus trap unverified | Audit pass with the browser; fix focus traps and menu keys | P1 | Manual + `read_page` |
| States (focus, hover, disabled, loading, empty, error) | UNVERIFIED | Mostly present | — | Audit pass | P1 | Manual |
| Responsiveness, light and dark | UNVERIFIED | Both themes exist | Fit has a 50% minimum in narrow windows (known) | Audit pass | P2 | Manual |
| Canvas, selection, shortcuts, zoom | COMPLETE (per HANDOFF; not re-verified) | — | Double-click retype not verified (known) | Verify in browser | P1 | Manual |
| Performance | UNVERIFIED | Full `session.json` rewritten on every edit (6.4 MB for Stratemark) | — | Atomic save debounced (≤1 per 500 ms, flushed on exit) | P0 (with D1) | Timing on a copy |

### H. GitHub hand-off (`session.mjs pullRequest()`)

| Feature | Status | Current | What's missing | Recommended | Pri | Test |
|---|---|---|---|---|---|---|
| Correct branches, never `main` | COMPLETE | `kerf/<slug>-<stamp>`, base = starting branch — verified on copy | Detached HEAD gives base `HEAD` | Refuse with a plain message on detached HEAD | P0 | Copy |
| Preserve unrelated changes | BROKEN | D2 | — | 3-way merge staging (A) | P0 | Copy |
| Build and parse checks | INCOMPLETE | Parse (all), build (Vite only) | Next, TS | (A) | P1 | — |
| Correct before/after pictures | INCOMPLETE | Works (northfold PR #2) | D3 race/crash | Edit lock during pictures + pending marker | P0 | Unit |
| Accurate descriptions | COMPLETE | Plain body + folded code details | — | — | — | — |
| Reliable PR updates | COMPLETE | Reuses open PR, comments; new branch if merged/closed (code) | — | — | — | — |
| Auth expiry, push failures, existing branches/PRs | INCOMPLETE | Plain messages for push failures; commit kept on branch | `gh pr create` failure is silent (falls back to compare link, no reason); branch name collision not handled | Surface `gh` stderr in plain words; if branch exists remotely, add `-2` | P1 | Copy with fake remote |
| Clear status, recovery from failed hand-offs | INCOMPLETE | "Hand off again to retry" | Working copy is left on the `kerf/` branch with no explanation in the UI | Show "You're on branch kerf/… (your pull request)" in the project menu | P1 | Manual |

### I. Commercial

| Feature | Status | Notes | Pri |
|---|---|---|---|
| Accounts (identity, sessions, sign-out) | MISSING | No backend. The local app identifies people only by GitHub login via `gh` | P2 — needs decision (section 4) |
| Plans FREE / PRO / TEAM | MISSING | — | P2 |
| Billing architecture | MISSING | — | P2 |
| Payment provider choice | MISSING | Needs evaluation and a founder decision; nothing will be signed up for | P2 |
| AI cost tracking per user | MISSING | Local tracking in P1 (E); per-user needs backend | P1 local / P2 |
| Founder admin | MISSING | — | P2 |

### J. Website (`website/`)

| Feature | Status | Current | What's missing | Recommended | Pri | Test |
|---|---|---|---|---|---|---|
| Deployment readiness | INCOMPLETE | Static, no build | Vercel deploys the repo root (the old prototype), not `website/` | Separate Vercel project with root `website/`, or move prototype to `/prototype` | P3 | Preview deploy |
| Domain and HTTPS | MISSING | — | Domains not confirmed bought | Founder action; Vercel handles HTTPS | P3 | — |
| Beta invite form with backend | BROKEN | W1 | Storage, validation, spam protection, honest states | Vercel serverless function → store (e.g. a sheet, Resend audience or the P2 backend); honeypot; success/error states | P3 (fix the misleading message at P0) | Form tests |
| Basic analytics | MISSING | — | — | Cookie-free (Plausible or Vercel Web Analytics) — no banner needed | P3 | — |
| Privacy and terms pages | MISSING | — | — | Draft pages; founder/legal review | P3 | — |
| Working links | INCOMPLETE | Anchors work; GitHub link points to the public repo; `hello@usetovi.com` depends on the domain | Verify mailbox | P3 | Link check |
| SEO and social metadata | INCOMPLETE | Title + description | Open Graph, Twitter card, favicon, canonical, `robots.txt`, `sitemap.xml` | Add | P3 | Validator |
| Responsive and browser testing | UNVERIFIED | — | — | Browser pass at 375/768/1280 | P3 | Manual |
| Download/install instructions | MISSING | — | — | After the installer exists | P3 | — |

### Later (P4, will not delay P0–P2)

Visual regression after edits · component impact ("used in N places") · design-system consistency audit · richer hand-off summaries · Figma match (2.1) · states (2.3). All MISSING; not required for private beta. Teams / collaboration: NOT REQUIRED FOR LAUNCH.

---

## 4. Other findings

**Duplicate implementations**
- Key saving exists twice: `kerf-home.mjs setEnv()` and `images.mjs saveEnv()`; routes `/api/key`, `/api/ai-key`, `/api/ai-provider` (start page) duplicate `/__kerf/keys`, `/__kerf/ai-config` (editor). Recommend: one `src/keys.mjs` used by both.
- GitHub login lookup (`gh api user`) is duplicated in `kerf-home.mjs` and `plugin.mjs`.
- `.env` parsing exists in `kerf-home.mjs`, `images.mjs envKey()` and `ai.mjs envValue()`.

**Dead code / leftovers**
- Root `index.html` (the old prototype) is still what Vercel serves. Keep as `/prototype` or retire; don't delete without Tobi's OK.
- Duplicate comment in `plugin.mjs` ("Which AI keys are saved…" twice).

**Placeholders, mock data, hardcoded values**
- Invite form (W1).
- `images.mjs` hardcodes `claude-opus-5-5` for illustrations, ignoring the chosen model/provider.
- Chrome locations hardcoded (fine; `TOVI_CHROME` override exists).
- Commit identity fallback `kerf@users.noreply.github.com` (fine but should say Tovi).
- `npx -y pnpm@latest`, `npx -y yarn` (unpinned, S6).

**Missing error handling**
- `save()` silent (D4). `readBody` has no size limit (a huge body can exhaust memory); `/thumb` accepts 4 MB base64, `/upload` 10 MB, `/direction` refs 1.5 MB each — fine but there is no global cap.
- Start page `JSON.parse(body)` on bad JSON → unhandled rejection → **the whole start page process exits** (see S7).

**Inconsistent behaviour**
- AI rollback works for Vite only (Next overlay not detected).
- Build check for Vite only.
- `session.json` mode 644 while `.env` is 600; chat and reference images are inside. Recommend 600.

---

## 5. Recommended order (what I'll do next, if you agree)

**P0 (now, ~1–2 days):** S1–S5 guard + bind to localhost + S7 bad requests answered with 400 instead of crashing + config-file deny-list + realpath; D1/D4/D5 atomic, backed-up, debounced history saves; D2 hand off commits only Tovi's changes; D3 edit lock + crash marker for pictures; detached HEAD; S6 package-manager pinning; X1 vendor `html-to-image`; W1 make the invite form honest (say it isn't connected yet, or hide it) until P3. All with tests.

**P1:** one-step install (Mac-first) with doctor checks and the untrusted-repo warning; Tailwind v4; Turbopack; error log + error IDs + "Report a problem" (local, opt-in); AI batch rollback, apply-only-proposed, local usage/cost log; editor accessibility pass.

**P2 (needs your decision first):** a small hosted backend for accounts, plans, billing and the admin view. My recommendation, to discuss at the P1 check-in: Supabase (auth + Postgres) or a Cloudflare Worker + D1, GitHub as the only sign-in, and a merchant-of-record payment provider so tax/VAT is handled for you. I'll bring a provider comparison (Stripe via Atlas, Paddle, Lemon Squeezy, Paystack) with current terms checked, not from memory.

**P3:** website deploy, real invite backend, analytics, privacy/terms drafts, metadata.
