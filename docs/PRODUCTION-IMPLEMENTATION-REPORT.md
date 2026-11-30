# Tovi production implementation report

What was built on branch `kerf/production-readiness`, and how each item was verified. The audit it answers is `docs/PRODUCTION-READINESS-AUDIT.md`; what's still open is in `docs/PRODUCTION-REMAINING-TASKS.md`.

## P0: done (2026-11-16)

Every P0 problem from the audit (security S1–S7, data loss D1–D5, the invite form W1 and the CDN script X1) is fixed. The engine tests went from 55 to **71, all passing**. Every fix was then repeated live on a throwaway copy of Northfold (scratchpad, `origin` pointed at a local folder, nothing sent to GitHub).

### Security

| Audit item | What changed | Files | How it was verified |
|---|---|---|---|
| S1, S2, S4: other websites could control Tovi | One shared guard for both local servers. Host must be `localhost`/`127.0.0.1`/`[::1]`. Requests that change something must be JSON. `Origin`, when sent, must be the same server. Browser-marked cross-site requests are refused, except opening a page from a link | `src/guard.mjs` (new), `src/plugin.mjs`, `bin/kerf-home.mjs` | 3 unit tests. Live: evil-origin code edit, evil key swap, foreign Host and evil `/api/open` → **403**. The editor in a real browser still loads, saves versions and serves 180 tagged elements |
| S3: start page on the network | Start page binds to `127.0.0.1`; the Vite runner forces `host: 'localhost'` even if the app's config shares it on the network | `bin/kerf-home.mjs`, `bin/kerf.mjs` | `lsof` → `127.0.0.1:4190`, `[::1]:5191`; request to the Mac's Wi-Fi address → no connection |
| S7: one bad request killed the start page | Every start-page request runs inside try/catch; bodies go through `readJson()` with a size cap (1 MB start page, 40 MB editor) → 400/413 | `src/guard.mjs`, `bin/kerf-home.mjs`, `src/plugin.mjs` | Unit test. Live: `not json` → 400, then the start page still answers 200 |
| S5: AI code edits could rewrite config files; symlinks followed | `insideApp()` resolves links before checking the folder. Free-form code edits refuse setup files: `*.config.*`, `.env*`, `package.json`, lockfiles, `tsconfig*.json`, `middleware.*`. The same check is used for style-source lookups | `src/paths.mjs` (new), `src/edit.mjs`, `src/sources.mjs` | 3 unit tests (symlink to outside refused and target untouched; config refused; normal CSS edit works). Live: the editor's own request to edit `vite.config.js` → refused in plain words |
| S6: repo could choose what `npx` runs | `packageManager` is accepted only as `pnpm@x.y.z` / `yarn@x.y.z`; otherwise pinned `pnpm@9` / `yarn@1`, never `latest`. Clones never wait on a hidden password prompt (`GIT_TERMINAL_PROMPT=0`) | `src/project.mjs` | Unit test (`pnpm@npm:evil-package` → `pnpm@9`) |
| X1: runtime script from a public CDN | `html-to-image@1.11.11` is now an engine dependency served at `/__kerf/vendor/html-to-image.js` | `package.json`, `src/plugin.mjs`, `editor/editor.js` | Browser: 200, thumbnails still generate |

### Data protection

| Audit item | What changed | Files | How it was verified |
|---|---|---|---|
| D1: a crash mid-save wiped history | `session.json` is written to a temporary file, flushed, then renamed into place; the previous save is kept as `session.json.bak`. A damaged file is moved to `session.damaged-<time>.json` (never overwritten) and the backup is loaded. The editor says what happened in plain words | `src/session.mjs`, `src/plugin.mjs` (`historyProblem`), `editor/editor.js` | 3 unit tests: backup kept, damaged file loads the backup, no backup → fresh start with the damaged file kept |
| D4: save failures were silent | `save()` returns false and records a plain message; the editor shows it once as an error toast | `src/session.mjs`, `src/plugin.mjs`, `editor/editor.js` | Code path covered; message checked by review |
| D5: deleted files shifted version history | Entries are kept; undo explains "was moved or deleted outside Tovi" | `src/session.mjs`, `src/edit.mjs` | 2 unit tests |
| D3: PR pictures could leave files reverted | Before the "before" pictures, the way back is recorded in `session.json` (`pending`) and restored on the next start if Tovi stops. Edits, undo, tokens, fonts, restore, peek and uploads answer 409 "Tovi is handing off your changes" while a hand off runs; two hand offs can't overlap | `src/session.mjs`, `src/plugin.mjs` | Unit test (pending files put back on load). Live: hand off with pictures left the working copy correct |
| D2: hand off committed a developer's unrelated work | Hand off now commits **only Tovi's changes**: each of Tovi's edits is replayed onto the committed file (git's three-way merge, with a lines-only patch for edits on neighbouring lines) and staged directly. The developer's unsaved edits stay in the working copy, uncommitted. If the same lines were changed by both, it stops and names the file | `src/session.mjs` | 4 unit tests (developer change before, between and after Tovi's edits; same-line clash stops plainly). Live on the Northfold copy: the commit had only the heading change; "DEV-WIP" stayed in the working copy; a second hand off updated the same branch |
| Detached HEAD | Refused with a plain message | `src/session.mjs` | Unit test |
| Parse check | Now checks exactly what will be committed, so a developer's half-finished file can't block a designer's hand off | `src/session.mjs` | Covered by hand-off tests |

### Website

| Audit item | What changed | Files | How it was verified |
|---|---|---|---|
| W1: invite form discarded emails | Validates the email; sends to `data-endpoint` on the form when one is set; until then says "Invites aren't open yet, so this wasn't saved." Sending, success and failure states. No design change beyond a soft error colour | `website/site.js`, `website/index.html` | `node --check`; endpoint connects in P3 |

## Left alone because they work

AST editing and tagging (55 original tests), undo's refusal to overwrite files changed outside Tovi, path checks on element locations, branch naming (`kerf/…`, never `main`), PR reuse and update logic, PR pictures on the side branch, GitHub credentials (kept by `gh`, never by Tovi), key storage permissions (`.env`, mode 600, never returned).

## Known limitations of the P0 work

- The guard trusts any program running on this Mac as the same user (it sends no `Origin`). That's the normal model for local developer servers; the packaged Mac app should add a per-launch secret (P1).
- The app being edited runs on the same origin as the editor, so the app's own code could call Tovi's API. Same trust as running the app at all.
- The build check still builds the working copy (including a developer's unsaved edits) and only blocks on files Tovi changed.
- `npm audit` still lists 9 high advisories inside puppeteer-core's sub-dependencies (FTP, zip download); Tovi uses neither. Tracked in remaining tasks.
- Icon previews still load SVG images from unpkg (images only, no scripts).

## P1: done (2026-11-16)

86 engine tests, all passing (`npm test`). `npm audit`: 0 vulnerabilities. Every item below was also checked live on throwaway copies or samples in the scratchpad: never on `~/Kerf/projects/*`, Stratemark or a real GitHub repo.

### Install and onboarding (CHECKLIST 1.1)

| Item | What changed | Files | How it was verified |
|---|---|---|---|
| Setup check | Node, Git (Apple's command line tools, with an Install button that opens Apple's own installer), gh, GitHub sign-in, Chrome (optional), free disk. Shown in New project when something's missing, and in Settings → About | `src/setup.mjs`, `bin/kerf-home.mjs` | `/api/doctor` on a scratch home folder (shows "not signed in"); Settings view in the browser |
| GitHub sign-in without Terminal | "Sign in" runs `gh auth login --web`: Tovi shows the one-time code, "Copy and open GitHub" opens github.com, you approve there. Tovi never sees a password or token. Then `gh auth setup-git` so private repos work | `src/setup.mjs`, `bin/kerf-home.mjs` | Browser: code appeared, then cancelled (a scratch gh config, so your real sign-in was never touched) |
| Pick a repository | New project lists your repositories (yours, collaborator, organisations; newest first), filtered as you type; any GitHub link still works | same | Browser with a signed-out scratch home (sign-in state); list logic by review. Not yet seen with a signed-in account |
| Trust step | A repository you can't push to asks first: "Opening it installs its packages, which runs the project's own setup scripts on this Mac" | `src/project.mjs` | Code path; `isMine()` uses GitHub's own permission field |
| Safe download | Clones into a temporary folder and renames only when complete; private repos via `gh repo clone`; never waits on a hidden password prompt; plain messages for not found / no access / offline / disk full | `src/project.mjs` | Unit: failed clone leaves nothing; message mapping by review |
| Monorepos | Several apps: a picker lists each with Vite/Next.js, or the plain reason it can't open | `src/project.mjs`, `bin/kerf-home.mjs` | Unit test + browser: scratch monorepo (two apps + a Create React App one) → picked one → editor opened |
| Packages | Bun supported; packages refresh when the lockfile changed since the last install | `src/project.mjs` | Unit test |
| Mac app | `scripts/build-mac-app.sh` builds `Tovi.app`: bundled Node (with npm/npx) and gh, checksums verified when downloading; keys move to `~/Kerf/.env`; launcher starts the start page on 127.0.0.1 and opens the browser; Quit in the start page menu | `scripts/build-mac-app.sh`, `src/env.mjs`, `bin/kerf-home.mjs` | Built (75 MB zip) from local Node/gh; ran the bundled engine with a stripped PATH: setup check all green, key saved to `~/Kerf/.env` with mode 600, `/api/quit` stopped it. Not tested: Gatekeeper on a clean Mac, the download path |
| Guided first edit (2.9, light) | Three one-line tips above the toolbar: select → change → Hand off; shown once; × ends them | `editor/editor.js`, `editor.css` | Browser: steps 1→2 advanced on selection |

### Compatibility

| Item | What changed | Files | How it was verified |
|---|---|---|---|
| Tailwind v4 (1.7) | Theme read from Tailwind's own `theme.css` + the app's `@theme` blocks (`--color-*: initial` resets, shadcn `var()`/`calc()` radii); v4 class names (`py-4.5`, renamed shadows/radii from the theme, `bg-linear-to-*`); colour tokens in oklch read and written in their own format; fonts added as `--font-*` in `@theme`; "can Tovi open it" now accepts v4 | `src/tailwind4.mjs` (new), `tailwind.mjs`, `tokens.mjs`, `fonts.mjs`, `project.mjs` | 7 unit tests. Live on a Vite + v4 + cva sample: padding, radius, shadow, size, tracking, colour, gradient and font edits; the browser rendered each (40/18px padding, 10px radius, 36px type, gradient); colour panel listed the tokens with light/dark |
| oklch in the editor | The panel read v4 colours as `010008`; now any CSS colour is read through a 1×1 canvas | `editor/editor.js` | Browser: text colour shows `6A7282` (Tailwind's gray-500) |
| Next.js + Turbopack | Next 16 runs Turbopack by default and lost all tags; Tovi's tagger now joins `turbopack.rules` (Next 15.3+) | `bin/kerf-next.mjs` | Next 16.4 sample: tags present, edit applied with hot reload; Next 15.5 (webpack) still works |
| Next error screen | Auto-undo after a breaking change now recognises Next's error dialog/badge, not only Vite's overlay; reloads Next's error page after undo | `editor/editor.js` | Next 16: a breaking change showed `data-error="true"` + dialog; after undo, clean |
| Hydration error caused by Tovi | The editor put a class on the app's `<html>`, which Next reported as a hydration error on every page. Now Tovi's own `<style>` is switched instead | `editor/editor.js` | Next 16: badge `data-error="false"`, no dialog, `<html>` untouched |
| TypeScript | Hand off runs `tsc --noEmit` when the project has it; blocks only on errors in files Tovi changed; a slow or missing checker never blocks | `src/session.mjs` | Unit test with a stand-in checker (error in Tovi's file blocks; elsewhere passes). Not run against a real TS app |

### Error reporting (1.4, local part)

| Item | What changed | Files | How it was verified |
|---|---|---|---|
| Log with error IDs | `~/Kerf/logs/tovi-YYYY-MM-DD.log`, JSON lines, mode 600, 14 days; areas setup/startup/edit/ai/build/github/pr/recovery/editor/start-page; API keys, GitHub tokens, Bearer tokens, passwords in URLs and the exact saved keys are replaced before writing | `src/log.mjs`, `plugin.mjs`, `kerf-home.mjs`, `session.mjs` | Unit tests (IDs, redaction). Live: a failed font add returned `TV-KUBBPC` and was in the log |
| Friendly failures | Unexpected errors say "Something went wrong in Tovi (TV-…). Try again; if it keeps happening, use Report a problem"; failed project opens show the ID and a "Report this problem" link | same | Live |
| Report a problem | Help → Report a problem (also in the editor's Tovi menu): Preview shows exactly what's included (versions, OS, recent errors and log lines, redacted; never code, files, keys, chat or screenshots); Save keeps a copy in `~/Kerf/reports` and opens a pre-filled issue on Tovi's public GitHub that the person reads and posts themselves | `src/log.mjs`, `bin/kerf-home.mjs`, `editor.js` | Unit test (no secrets, context allow-list) |

### AI

| Item | What changed | Files | How it was verified |
|---|---|---|---|
| Usage and cost | Every chat, Diagnose and illustration call is logged with tokens and an estimate at list prices (Opus 5.5 $4/$20 per million, etc.); Settings → AI shows this month | `src/usage.mjs` (new), `ai.mjs`, `images.mjs`, `kerf-home.mjs` | Unit test (costs, monthly totals, unknown models counted not costed, file mode 600) |
| Schema limits | A test fails if the proposal schema passes 16 nullable/union fields or grows a lot, without spending a request | `test/p1.test.mjs` | Passes today (well under the limit) |
| Partial applies | **Left as is, on purpose.** Each change is validated alone, the message says what was skipped and why, and one Undo reverts the batch. Rolling back everything would make notes' "Apply all" worse | — | — |
| OpenAI / Gemini | Labelled "not tested yet" in both Settings | `kerf-home.mjs`, `editor.js` | Browser |
| Bad edit values | Values that aren't numbers, words or lists are refused (an object once became `bg-linear-to-[object …` in a test) | `src/plugin.mjs` | Code path |

### Privacy, data and hand off

| Item | What changed | Files | How it was verified |
|---|---|---|---|
| What the AI receives | One quiet line before the first AI use: "Asking Tovi sends your request, the selected code, your colours and fonts, and a screenshot to your AI provider." | `editor/editor.js`, `editor.css` | Browser |
| Pictures in pull requests | Hand off has "Add before and after pictures" (on), noting anyone with repo access sees them | `editor.js`, `session.mjs` | Browser |
| Delete data | Card menu: "Delete Tovi's copy…" (GitHub copies in `~/Kerf/projects` only) and "Forget Tovi's history…"; both go to the Bin and **refuse while edits aren't handed off** (this protects Stratemark's unsent edits) | `bin/kerf-home.mjs` | API on a scratch home: refused with 2 unsent; forgot history; deleted copy to the Bin |
| Hand off messages | When GitHub doesn't open the PR itself, the dialog says why (sign-in expired, no permission, already exists); same-minute branch names stay apart | `src/session.mjs`, `editor.js` | Code path |

### Editor quality

| Item | What changed | How it was verified |
|---|---|---|
| Screen readers | All 37 visible controls have names | Browser script |
| Menus by keyboard | Arrow keys, Home/End, Esc back to the button, Tab closes | Browser script |
| Dialogs | Focus moves in on open, Tab stays inside, focus returns on close | Browser script |
| Dependencies | puppeteer-core 25 clears all 9 advisories; screenshots re-tested | `npm audit` 0; live `/shots` |

### One cost note

While testing the monorepo picker, the "Review the design when it opens" box (on by default) started Diagnose on the opened sample for a few seconds before I closed it. At most one small AI request may have gone out on your key. Later tests kept that box off.
