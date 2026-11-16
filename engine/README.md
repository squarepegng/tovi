# Tovi engine

The core idea from the PRD: link every element on screen to the exact line of
code that made it, then change that code the way a careful developer would.
Designers edit the real, running app like Figma; the changes go to developers
as one GitHub pull request.

New to this project? Read `../HANDOFF.md` first.

## What it works with

- React apps built with **Vite**, or with **Next.js 13+** (webpack, or Turbopack: the default from Next 16)
- Styled with **Tailwind CSS v3** (`tailwind.config` in JS or TS) or **v4** (CSS-first `@theme`, shadcn's oklch tokens)

Tested on: Northfold (Vite + Tailwind v3), a Vite + Tailwind v4 + cva sample, and Next.js 15.5 (webpack) and
16.4 (Turbopack) samples with Tailwind v4. Not yet tested on a real team's Next.js or v4 project.

Anything else gets a plain explanation on the start page: Create React App, Remix,
Astro, Gatsby, no Tailwind, or Next.js 12 and older.

## Open a project (start screen)

```bash
cd engine && npm install
node bin/kerf-home.mjs        # then open http://localhost:4100
```

The start page has three parts: **Projects** (open a project, recent projects), **Settings** (AI keys,
about) and **Help** (getting started, shortcuts).

Paste a GitHub link (`github.com/team/app`) or a folder path. Tovi downloads
the repo into `~/Kerf/projects/`, finds the React + Tailwind app inside it
(monorepos included), installs it with the repo’s own package manager, starts
it with Tovi attached and opens it. Edits change Tovi’s copy, not your
original folder or GitHub, until a PR is made.

Tovi opens your app inside its editor at `/__kerf/`:
- **Top bar:** project, branch, page, desktop/tablet/mobile, zoom, version history, Create PR.
- **Left:** Chat (always there) and Layers, as two tabs. **Right:** Design.
- **Bottom:** the toolbar: Select and Interact, add, annotate, undo, changes.
- **Present** (▶ in the top bar) shows the app full screen; Esc to come back.

Keys:

| Key | Does |
|---|---|
| **V** | Select: click to select and edit |
| **P** | Interact: use the app (links, menus, forms) |
| Hold **⌘** | Click through to the app while selecting |
| **A** | Annotate |
| **⌘K** | Jump to the chat (about the selection, or the whole screen) |
| **⌘,** | Settings (Tovi at work, AI style, look-alikes, arrow keys, panels, AI keys) |
| **⌘Z** | Undo |
| **⌘+** / **⌘−**, pinch | Zoom in / out |
| **⇧1** / **⇧0** | Fit / 100% |

Click to select (Shift-click for several), double-click text to retype it (including text passed into a
component, like a button label or a section title: Tovi changes it where the component is used), and
drag a field’s icon to scrub its value.

## Run one app directly

```bash
node bin/kerf.mjs /path/to/app        # e.g. …/apps/web
```

It picks the right runner:
- **Vite:** loads the app's own `vite.config` with Tovi's plugin first.
- **Next.js:** `bin/kerf-next.mjs` starts Next's dev server behind a small Tovi server and adds Tovi's tagging loader through Next's own config loading.

Either way, the app's repo and config are not modified.

## How it works

- **Tags elements with their source.** Before the framework compiles JSX,
  each element gets `data-kerf="file.tsx:line:col"` (where it's defined), and
  component usages get `data-kerf-use=…` plus `data-kerf-n` (the component
  name). Dev only; production builds are untouched.
- **Edits Tailwind classes through the syntax tree.** It finds the right JSX
  element, then rewrites only its class string, including strings inside
  `cn()`, `clsx()`, `twMerge()` and shadcn-style `cva()` variants. It knows
  which classes conflict (`text-sm` is a size, `text-muted` is a color).
- **Uses the team's own scale.** It reads the app's Tailwind config, so 8px
  becomes `rounded-lg`, Bold becomes `font-bold` and `surface-2` stays a
  token. Values off the scale become arbitrary classes and are flagged.
- **Finds where a style really lives.** If an element's classes come from a
  style table (`STATUS_STYLES[status]`), a constant, an if/else, a class object
  or a CSS class built with `@apply`, Tovi follows them there and changes them
  at the source. The panel says where ("Styles come from CONFIDENCE_STYLES
  “verified” in lib/format.ts") and lets you pick the reach: *Only this one*,
  *All “verified”* or *All 4*. One undo covers every file a change touches.
- **Keeps look-alikes together.** Copies written out separately that look the same (four feature cards,
  their titles, a row of nav links) are found automatically: the panel says “4 look alike”, the others are
  outlined, and style changes go to all of them (or *This one*). Text stays per element. One undo for the lot.
- **Edits the design system.** Click the frame name (“Desktop”) to select the page; the panel shows the app's
  colour tokens with their light and dark values. Change one and every screen
  follows. Tovi edits the CSS variable (or the Tailwind config) in the format it
  was written in.
- **Edits per screen size.** "All sizes", or only mobile, tablet or desktop.
  These use mobile-first `md:`/`lg:` classes, and the other sizes keep how they looked.
- **Is safe.**
  - Every change is re-parsed before it's written. If a change still breaks
    the page, Tovi undoes it automatically.
  - Undo refuses to overwrite a file that changed outside Tovi.
  - Text that comes from data or code is protected, and Tovi says why.

## Design panel

With nothing selected, the panel says how to start and shows the page: its screen size, unsaved changes, the design-system colours and handy shortcuts. It hides while you interact with the app. With a selection, it shows only what fits:
- Text gets typography; icons get an icon color.
- Frames get auto layout.
- Padding and margin appear when used; otherwise there's a **+** to add them.

Everything is named the way a designer would say it, e.g.
*Title “Stratemark”*, *Button “Enter”*, *Row*, *Stack*.

The sections:
- **Typography:** size, weight, line height, letter spacing, align.
- **Color:** text color, fill (solid, gradient, gradient text), stroke.
- **Shape and effects:** radius (or per corner), opacity, shadow.
- **Auto layout:** direction, wrap, 3×3 alignment, gap, space between, padding.
- **Size:** Hug / Fill / Fixed, plus margin.
- **Component properties** (e.g. icon weight, button variant). For variant
  components, choose *Only this one*, *All “ghost”* or *Every Button*.

On the canvas:
- Drag padding and size handles (they snap to 4px; hold Shift for 1px).
- Hold Alt to measure spacing.
- Drag the selection to reorder it.

The canvas keeps the app at its real width and scales it to fit, like a Figma frame.

## Structure

Use the action row in the Design panel, or keys:

- **Move up/down** (⌥↑ ⌥↓), or **drag** the selected element over its siblings
- **Duplicate** (⌘D) and **Delete** (⌫)
- **Group into a frame** (⌘⌥G) and **Ungroup** (⇧⌘G)
- **Swap** an icon (searchable picker with previews, from the same icon library) or a component for another of yours
- **Add** (I): text, heading, button (your Button if you have one), image (upload), icon, frame, or any of your components, before, after or inside the selection
- **Images**: replace by upload or link, alt text, cover/contain/fill. Uploads go to `public/kerf/`.
  - **Find a photo** searches Unsplash (free; save an Access Key on the start page). Tovi credits the photographer.
  - **Draw one** asks Claude for three flat SVG illustrations in the app's own colours; pick one and it's saved to `public/kerf/`.

Tovi adds and removes imports for you. Elements shown by a condition or
repeated by a list are protected: Tovi explains and points you to the parent.

## AI

Paste your Anthropic key in Settings once. It's saved to `engine/.env` (git-ignored, only you can read it),
or `~/Kerf/.env` in the Mac app (`TOVI_ENV`). Usage and an estimated cost per request are logged to
`~/Kerf/usage.jsonl` and shown in Settings → AI. Then:

- **Chat (⌘K):** describe a change to the selection (with its parents and children), or to the whole screen when nothing is selected.
- **Notes (A):** drag over an area (or click for a pin) and write what should change in the bar that opens
  there. The mark becomes a number; notes collect as tasks in the chat. **Apply** has Tovi work out and apply
  the change for each task (or say why it can't), with one **Undo** for the lot.
- **Attachments and voice:** paste, drop or attach images; Claude sees them and
  can place one in the design. Ask for "an illustration of…" or "a photo of…" and Tovi shows options to pick from. The mic dictates in your browser's language (Chrome, Safari).

All three share one conversation, which is saved, so you can follow up anywhere.

**Watching Tovi work.** Tovi has an amber cursor with its name. While it thinks, it looks over a few of the elements
it's reading, then rests there ("Thinking…"). When it applies, it selects each element, clicks, and a small tag shows
exactly what's changing as the change lands. Tasks run in parallel behind the scenes; on screen it's just Tovi. One
undo takes back the whole set; a click or key finishes at once; turn it off in the Tovi menu.

Claude (`claude-opus-5-5`) first decides the best approach:
- what the designer really means ("too bright" on a dark screen means lower contrast for the dark theme)
- where the style lives
- how far the change should reach (this element, every instance, every status, the palette)

It says that plan in one sentence, then answers with the same edits the panel makes:
- styles (at the element or its source), properties and text
- structure: delete, duplicate, move, swap, insert, replace, group, images
- colour tokens
- as a last resort, a small code change, shown as a before/after diff. If it breaks the page, Tovi undoes it automatically.

Chat requests apply straight away (you watch Tovi make them), with **Undo** in the answer. Annotation tasks wait for
**Apply**. Every applied change can be undone. Requests about behavior or data
are answered as developer work, with no edits.

## Versions and pull requests

- **Saving versions:** a version saves itself every few minutes of edits, when you move to another page and when you present, or when you click **Save as a version** in History.
- **History:** shows each version. You can see the screen **before** it, or **undo back** to it.
- **Create PR:** commits Tovi’s edits on a `kerf/…` branch, pushes it, and opens the pull request with GitHub’s `gh` CLI (or gives you the link to finish on GitHub).
  - The PR description lists what changed in plain words, with code details folded away.
  - Creating it again on the same branch updates that pull request.
- **Saved sessions:** history, versions and chat are kept in the app's `.kerf/` folder (git-ignored), so they survive restarts.

## Local API (same origin as the app)

| Route | Does |
|---|---|
| `GET /__kerf/theme` | The app's tokens, scales and breakpoints |
| `POST /__kerf/inspect {loc}` | The element's tag, classes, properties and whether its text is editable |
| `POST /__kerf/edit {loc, ops?, text?, props?, cva?, bp?}` | Apply changes, e.g. `ops: [{prop:'radius', value:8}]`, `bp: {mode:'only', start:null, end:'md'}` |
| `POST /__kerf/structure {loc, op}` | Delete, duplicate, move, swap, insert, replace, group, ungroup, image |
| `POST /__kerf/undo` | Undo the last edit |
| `GET /__kerf/tokens`, `POST /__kerf/token {name, hex, which}` | The colour palette; change a token (light, dark or both) |
| `GET /__kerf/changes` | Every edit made this session |
| `POST /__kerf/ai`, `/__kerf/ai/apply` | Ask Claude for a proposal; apply it |
| `GET /__kerf/versions`, `POST /__kerf/version`, `/restore`, `/peek` | Versions |
| `GET /__kerf/images/photos?q=`, `POST /__kerf/images/illustrate {prompt}` | Search Unsplash photos; draw illustration options |
| `POST /__kerf/pr` | Create or update the pull request |

Style properties: `bg`, `color`, `borderC`, `fontSize`, `fontWeight`,
`lineHeight`, `letterSpacing`, `align`, `radius`, `rTL`/`rTR`/`rBR`/`rBL`,
`padX`, `padY`, `mX`, `mY`, `gap`, `borderW`, `opacity`, `shadow`, `w`, `h`,
`layout`, `alignItems`, `justify`, `wrap`, `gradient`, `clipText`, `fit`.

## Tests

```bash
npm test                                   # engine tests
node scripts/live-check.mjs http://localhost:5173   # real edits against a running app
```

## Next

The founder is choosing what comes next from `../CHECKLIST.md`. The leading ideas:
- **Match to Figma**
- **Hover, disabled and empty states**
- See `../docs/PRODUCTION-REMAINING-TASKS.md` for what's left before beta and launch.

## Building the Mac app

```bash
scripts/build-mac-app.sh            # downloads Node and gh (checksums verified) → ../dist/Tovi.app and Tovi.zip
```

Unsigned until there's an Apple Developer account (people right-click → Open the first time). The app starts the
start page on this Mac only and opens it in the browser; quit from the start page menu.
