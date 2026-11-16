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
