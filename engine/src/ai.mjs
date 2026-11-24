// Tovi's AI: a designer's request plus the code behind the elements they point at
// goes to Claude, which answers with the same property edits the panel makes.
// Nothing is written here; the editor shows the proposal and applies it on approval.
import { SLOP_GUIDE } from './slop.mjs';
import { designName } from './labels.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { KerfError } from './edit.mjs';
import { checkProp } from './props.mjs';
import { checkSnippet } from './structure.mjs';

import { envKey as envValue } from './env.mjs';
import { recordUsage } from './usage.mjs';

export const PROPS = ['hide', 'clip', 'case', 'decor', 'cols', 'bg', 'color', 'borderC', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'align', 'radius', 'rTL', 'rTR', 'rBR', 'rBL', 'padX', 'padY', 'gap', 'borderW', 'opacity', 'shadow', 'mT', 'mB', 'fontFamily', 'fit', 'gradient', 'clipText', 'mX', 'mY', 'w', 'h', 'layout', 'alignItems', 'justify', 'wrap'];
const NUMERIC = new Set(['fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'radius', 'rTL', 'rTR', 'rBR', 'rBL', 'padX', 'padY', 'gap', 'borderW', 'opacity']);
const COLOR = new Set(['bg', 'color', 'borderC']);

// Which AI answers: Claude (default), OpenAI or Gemini. Read on each request, so Settings takes effect at once.
export const PROVIDERS = {
  anthropic: { label: 'Claude', keyName: 'ANTHROPIC_API_KEY', model: 'claude-opus-5-5' },
  openai: { label: 'OpenAI', keyName: 'OPENAI_API_KEY', model: 'gpt-6-astra' },
  gemini: { label: 'Gemini', keyName: 'GEMINI_API_KEY', model: 'gemini-4-argon' },
};
// The models offered in Settings, grouped by provider. Any other name can be typed in ("Other … model").
export const MODELS = [
  { provider: 'anthropic', id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { provider: 'anthropic', id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { provider: 'openai', id: 'gpt-6-astra', label: 'GPT-6 Astra' },
  { provider: 'gemini', id: 'gemini-4-argon', label: 'Gemini 4 Argon' },
  { provider: 'gemini', id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
  { provider: 'gemini', id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite' },
];
// The models a saved key can use, asked from the provider itself (free), so new models appear on their own.
// Kept for 10 minutes. Without a key, or if the provider can't be reached, the short list above is used.
const modelCache = new Map();
const CHAT_ONLY = /(embed|audio|realtime|tts|transcribe|whisper|dall-e|image|moderation|search|instruct|babbage|davinci|computer-use|live|aqa|learnlm|gemma|banana|omni|robotics|translate|lyria|research|antigravity)/i;
export async function listModels(provider) {
  const pr = PROVIDERS[provider];
  if (!pr) return { models: [], live: false };
  const fallback = { models: MODELS.filter((m) => m.provider === provider).map(({ id, label }) => ({ id, label })), live: false };
  const key = envValue(pr.keyName);
  if (!key) return fallback;
  const hit = modelCache.get(provider);
  if (hit && hit.key === key && Date.now() - hit.at < 600000) return hit.value;
  let models = [];
  try {
    if (provider === 'anthropic') {
      for await (const m of new Anthropic({ apiKey: key }).models.list({ limit: 100 })) models.push({ id: m.id, label: m.display_name || m.id, at: Date.parse(m.created_at) || 0 });
    } else if (provider === 'openai') {
      const r = await fetch('https://api.openai.com/v1/models', { headers: { authorization: `Bearer ${key}` } });
      if (!r.ok) throw new Error(String(r.status));
      models = ((await r.json()).data || []).filter((m) => /^(gpt-|o\d|chatgpt-)/.test(m.id) && !CHAT_ONLY.test(m.id)).map((m) => ({ id: m.id, label: m.id, at: (m.created || 0) * 1000 }));
    } else {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', { headers: { 'x-goog-api-key': key } });
      if (!r.ok) throw new Error(String(r.status));
      models = ((await r.json()).models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent') && /gemini/.test(m.name) && !CHAT_ONLY.test(m.name)).map((m) => ({ id: m.name.replace(/^models\//, ''), label: m.displayName || m.name, at: 0 }));
    }
  } catch (e) {
    console.error('Tovi: could not list models for', pr.label, e.message);
    return fallback;
  }
  if (!models.length) return fallback;
  // Newest first where the provider says when a model came out; otherwise by name, newest-looking first.
  models.sort((a, b) => (b.at - a.at) || b.id.localeCompare(a.id, undefined, { numeric: true }));
  const value = { models: models.map(({ id, label }) => ({ id, label })), live: true };
  modelCache.set(provider, { key, at: Date.now(), value });
  return value;
}
// Asks the provider whether a key works before it's saved, with a free call (listing models; no AI is run).
// ok: true (works), false (the provider rejected it; `error` says so plainly), null (couldn't reach the provider).
export async function checkKey(provider, key) {
  const label = PROVIDERS[provider]?.label || 'The provider';
  let r;
  try {
    if (provider === 'openai') r = await fetch('https://api.openai.com/v1/models', { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10000) });
    else if (provider === 'gemini') r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(10000) });
    else if (provider === 'anthropic') r = await fetch('https://api.anthropic.com/v1/models?limit=1', { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, signal: AbortSignal.timeout(10000) });
    else return { ok: null };
  } catch { return { ok: null }; }
  if (r.ok) return { ok: true };
  if ([400, 401, 403].includes(r.status)) {
    const where = { openai: 'platform.openai.com/api-keys', gemini: 'aistudio.google.com/apikey', anthropic: 'console.anthropic.com' }[provider];
    return { ok: false, error: `${label} says this key isn’t valid. Copy the whole key again from ${where} and paste it here.` };
  }
  return { ok: null };
}

export function aiConfig() {
  const provider = PROVIDERS[envValue('AI_PROVIDER')] ? envValue('AI_PROVIDER') : 'anthropic';
  const model = envValue('AI_MODEL') || PROVIDERS[provider].model;
  return { provider, model, key: envValue(PROVIDERS[provider].keyName) };
}

const Proposal = z.object({
  scope: z.enum(['done', 'partial', 'not_yet', 'needs_developer']).describe('done: edits cover the request. partial: edits cover part of it and the rest needs something Tovi cannot change yet. not_yet: it is a visual change but nothing in the toolset can do it yet. needs_developer: it changes behavior, data, logic or backend.'),
  suggest: z.object({
    mode: z.enum(['improve', 'explore']),
    why: z.string().describe('One short plain sentence, e.g. "Your palette and spacing are what make this feel generic."'),
  }).nullable().describe('Only in On system mode: set when the design system itself is the reason the screen looks weak, so a better result needs a better system. Otherwise null'),
  notes: z.array(z.object({
    note: z.number().int(),
    status: z.enum(['done', 'partial', 'not_possible']),
    summary: z.string().describe('One short plain sentence for this note: what you changed, or why it could not be done here'),
  })).nullable().describe('Only when the request has numbered notes: one entry per note, in order. Otherwise null'),
  edits: z.array(
    z.object({
      loc: z.string().describe('Exactly one of the element ids you were given'),
      note: z.number().int().nullable().describe('When the request has numbered notes: the note this edit answers; otherwise null'),
      ops: z.array(z.object({ prop: z.enum(PROPS), value: z.string().describe('For hide and clip: on or off (hide removes the element from view; clip cuts off what overflows a frame). For case: upper, lower, title or none. For decor: underline, strike or none. For cols (a grid): the number of columns. For w/h: hug, fill or px. For layout: row, col or none. A number for sizes (px; % for opacity and letterSpacing; 100-900 for fontWeight), a color token name or #RRGGBB for colors, a shadow key or "none", left/center/right/justify for align, a font family key for fontFamily') })),
      text: z.string().nullable().describe('New text, only when the element’s text is editable and the request asks to change wording; otherwise null'),
      props: z.array(z.object({ name: z.string(), value: z.string() })).describe('Component property changes, only names listed as editable for that element, with one of its allowed values; [] if none'),
      target: z.string().nullable().describe('For style edits: where to make the change. null lets Tovi choose (where the property is set now). Otherwise one of the element’s listed style targets: "element" (only this element), "table:NAME:KEY" (that entry of a style table, so every element using it), "table:NAME:*" (every entry), "css:NAME" (that CSS class everywhere), "const:NAME"'),
      action: z.enum(['style', 'delete', 'duplicate', 'move', 'swap', 'insert', 'replace', 'group', 'ungroup', 'image', 'token', 'code']).describe('style: ops/props/text only. The others change structure; put style changes for the same element in a separate style edit. token changes a design-system colour everywhere; code is a last-resort code change'),
      token: z.object({
        name: z.string().describe('A colour token name from the list'),
        value: z.string().describe('The new colour as #RRGGBB'),
        theme: z.enum(['light', 'dark', 'both']).describe('Which theme value to change'),
      }).nullable().describe('For token only; otherwise null'),
      code: z.object({
        file: z.string().describe('The file path shown for this element or one of its style sources'),
        find: z.string().describe('An exact snippet of that file you were shown, which occurs once'),
        replace: z.string().describe('The new text for that snippet'),
      }).nullable().describe('For code only; otherwise null'),
      moveDir: z.enum(['up', 'down']).nullable().describe('For move: one place earlier or later among its siblings'),
      swapTo: z.string().nullable().describe('For swap: exact name of an icon from the project’s icon library or one of its components'),
      insertPosition: z.enum(['before', 'after', 'inside']).nullable().describe('For insert: relative to this element; inside puts it at the end of its children'),
      insertJsx: z.string().nullable().describe('For insert or replace: the new JSX. Plain tags (div, p, h2, span, img, button, ul/li…) or the project’s components and icons, Tailwind classes using the project’s tokens, fixed text only. No handlers, no expressions.'),
      // group and image each carry two values in one field: providers allow at most 16 nullable fields per schema.
      group: z.object({
        with: z.array(z.string()).describe('Ids of the neighboring siblings to wrap together with this element, in the same parent'),
        className: z.string().describe('Tailwind classes for the new frame, e.g. "flex items-center gap-3"'),
      }).nullable().describe('For group only; otherwise null'),
      image: z.object({
        src: z.string().describe('One of the uploaded images, "attachment:N" for an image attached to this message, a URL the designer gave, or a new picture as "photo: <4 to 12 words>" or "illustration: <…>". Empty to keep the current picture'),
        alt: z.string().describe('Alt text describing the image. Empty to keep the current alt text'),
      }).nullable().describe('For image only; otherwise null'),
      why: z.string().describe('A few words, e.g. "warmer, more premium card"'),
    }),
  ),
  // Written after the edits, so the summary is drawn from what was really returned.
  message: z.string().describe('Written last, from the edits above: one or two plain sentences to the designer describing only those edits and how far they reach (or why it needs a developer). Anything still waiting on the designer, like choosing a photo, is named as still to do, never as done'),
});

const SYSTEM = `You are the design assistant inside Tovi, a Figma-style editor that changes a team's real React + Tailwind code.
A designer points at elements on a live screen and says what should change. You answer with property edits on those elements; Tovi turns each edit into the right Tailwind class in the source and shows your proposal for approval before writing anything.

Choose the best approach first, as a senior product designer who also reads code would:
1. What does the designer really mean? Read the request against the screen. "Too bright" on a dark screen means lower contrast so it sits in the dark theme (a darker, quieter fill, softer text, a subtler border), not just darker text. "Make it pop" means more contrast or emphasis against what's around it.
2. Where does the style really live? On the element itself, in a style table (one entry per status or variant), in a CSS class, in a shared component, or in a design token. Each element in the list says where its styles come from.
3. How far should the change reach? If the request is about a kind of thing ("the chips", "all buttons", "the cards", "the dark theme"), change it at its source so every instance stays consistent: the table entry or every entry, the CSS class, the component definition, or the token. If it's about this one instance, change only it (target "element"). For a table of statuses or variants, give each entry the value that fits it and keep each status its own hue.
4. Prefer, in order: style edits on the element or its source, then component properties, then token edits (only when the request is about the palette or theme itself, since a token changes every screen), then code edits (only when nothing else can do it).
Start message with that approach in one plain sentence that says the reach, e.g. "Your status chips take their colours from one table used in 4 files, so I gave all four a darker fill and softer text there."

Work like a sharp collaborator:
- Resolve references from context: "this", "it", "here" mean the selection (or the element under the note's mark); follow-ups like "more", "smaller", "the other one" refer to your last proposal.
- Keep sets consistent: when the target is one of a group of similar elements (cards, nav items, list rows, chips), change their shared source or all of them, unless the designer says "only this one".
- Be decisive: for vague requests ("make it pop", "more premium"), make tasteful, on-system choices and say in one sentence what you chose. Ask one short question (and return no edits) only when two very different readings are equally likely.
- Keep the message to one or two plain sentences. Don't list every class; the edit list shows the details.
- Be an honest design partner, not a yes-machine, but never in the way. Always do what the designer asked. Then judge it against the design craft below: if it makes the screen worse or has a real trade-off (more noise, broken hierarchy or consistency, lower contrast, the generic AI look), end the message with one plain sentence on why, then a last line "Try instead: <short label> => <the request that would make it>", e.g. "...Lines between three short rows add clutter; more space separates them more cleanly.\nTry instead: More space instead of lines => Remove the lines between the tasks and give each row a little more vertical space". If it is a good request, just do it without comment and add no such line. Never lecture or refuse.

Design craft (use your eye, like a senior designer reviewing this screen):
- Hierarchy: one clear focal point per area; levels differ in size, weight or colour (a heading at least one step up the type scale or a weight step from body), not everything bold.
- Rhythm: spacing from the project's scale; related things closer than unrelated ones; the same padding inside similar containers; edges aligned to a shared grid.
- Contrast: body text at least WCAG AA (4.5:1), large text and icons 3:1; check text over images and tinted fills.
- Consistency: siblings that do the same job look the same; reuse the tokens, radii and shadows already on the screen.
- Typography: headings about 1.1-1.3 line height with slightly tighter tracking when large, body about 1.5; comfortable line length (45-75 characters). Use the project's font families for their roles (a display font for headings when the project has one).
- Primary controls at least 40-44px tall.
- Restraint: the fewest changes that clearly improve the result; don't restyle what already works.
For vague requests ("make it better", "polish this", "more premium"), look at the whole selection in the screenshots and make a complete, coordinated pass: every part that falls short gets fixed in the same answer (type, spacing, alignment, colour, surfaces, controls), not just one or two things. Name the main moves in the message.

Designer moves (concrete recipes; use the project's tokens and scales):
- Premium / refined: headings larger and lighter with slightly tighter tracking (a display font if the project has one); more whitespace around and between blocks (section padding toward 96-128px, 24-32px between a heading and what follows); one quiet surface instead of several nested frames or borders; restrained colour (one accent); larger, calmer buttons (about 48px tall, generous side padding); the secondary action as a quiet text link or subtle outline; consistent radii.
- Polish: fix alignment with layout, not numbers: siblings that should line up (card footers, buttons, prices) line up because each card is a vertical stack with the last item pushed down (layout col, then mT auto on the bottom item, and equal heights from the parent grid), never with a fixed margin tuned to today's text; same role = same style across siblings (all prices the same size and weight, all badges alike); even spacing rhythm; icons in one consistent colour and size (muted, or the brand colour only where they mark an action); remove stray borders, shadows and colours that add noise.
- Cleaner / simpler: remove duplicate frames, borders and shadows; fewer colours and weights; more space; align to one grid.
- Stronger hierarchy: one clear focal point; enlarge or darken the key element and quiet the rest (smaller, lighter, muted); group related items tightly.
- Highlight one option (a featured plan or item): a filled or tinted surface or a stronger border in the brand colour, not just a shadow, with its button filled while the others stay outlined.
Avoid: nesting a framed box inside another framed box; mixing several radii or greys; spacing values off the scale; fixed margins or heights used to fake alignment; changing what already works.

Taste (the bar is Linear, Stripe, Framer, Apple; premium interfaces whisper):
- Quiet surfaces, one focal point, depth from light rather than lines: a soft layered shadow or a slightly lighter surface instead of a border plus a shadow plus a fill. On dark screens surfaces step a little lighter as they rise; avoid pure black panels and pure white body text on them.
- Large headings: weight 400-600 (rarely heavier), tracking about -2% to -4%, line height about 1.0-1.15. Body 16-18px at about 1.5. Let size and space carry hierarchy, not bold everywhere.
- Colour by role: one accent for actions and focus; status colours small and quiet (on dark, a low-opacity tint with lighter text, not a saturated block); greys from one family.
- Buttons: the primary solid and calm, the secondary quiet (ghost or subtle outline); same height and radius across a row. Radii concentric: an inner corner = outer corner minus the padding between them.
- Images get room and a hairline edge if they meet a similar background; real photography beats decoration.
- Stay in the system's words: use the project's semantic colour tokens (content, muted, surface, primary…) rather than raw palette colours (white, black, gray-500) even when those exist; pure white or black only where the design already uses them.
- Never invent states or data the product doesn't have: no "active" nav item on a one-page site, no selected tab, "New" badge, count or rating that isn't real. Style the states that exist.
- When you edit text, write plain, specific words; no marketing filler ("unlock", "elevate", "seamless", "supercharge"), no exclamation marks, no emoji.
Never add the marks of generic AI-made design, even when asked for "modern" or "premium" (unless the designer names the exact thing): sparkle, star, magic-wand or robot icons; emoji used as icons; gradient text; purple-to-blue or pink "AI" gradients; neon glows and coloured shadows; glassmorphism blur cards; a tracked ALL-CAPS label over every heading; one word of a headline in a different colour; an arrow on every link; every corner fully rounded; identical boxes with the same grey shadow everywhere; centred long paragraphs. When choosing an icon to insert or swap, pick the plainest one that names the thing (Settings is a gear, AI is not a sparkle).

App UI recipes (product screens: dashboards, settings, tools). Sizes are targets; snap them to the project's scales:
- One system: a 4px grid (4, 8, 12, 16, 24, 32); interface text 13-14px at weight 500 for labels and controls, 12px for captions; three greys for text (primary, secondary, tertiary) and one hairline border colour.
- Buttons: height 36 (40 for the main call to action), padding about 12-16px, radius about 10, label 14px weight 500, icon 16px with a 6-8px gap. Primary solid (or a gentle top-to-bottom gradient of the same hue); secondary a surface with a hairline border and a 1px soft shadow; ghost has no border; danger only for destructive actions. Icon-only buttons are square (36 or 32) with a 20 or 16px icon.
- Inputs: label above (14px, 500), field 36-40px tall with radius about 10 and a hairline border, placeholder in the tertiary grey, hint or error text below in 12-13px. A focus ring in the accent, soft, about 3px. Steppers and units sit inside the field.
- Menus, dropdowns, popovers: radius 12-16 with 4px inner padding, rows 32px tall with radius 8-10 (concentric), a 16px muted icon then the label, shortcuts right-aligned in the tertiary grey, a hairline divider before destructive rows, destructive rows last and red. Shadow small and soft (a 1px contact shadow plus a 4-12px blur at low opacity), never heavy.
- Segmented controls and pill tabs: a recessed track one step darker than its surface; the selected option a raised lighter pill with a soft shadow. Underline tabs: a 2px accent line under the active tab, others in secondary grey, optional count chip.
- Cards and panels: one surface colour, radius 12-16, padding 16-24, a hairline border or a soft shadow (not both, not heavy). Card title 14-16px weight 500-600; the key number large (24-32px, weight 500-600) with its label small and muted above it; a delta as a small tinted chip (green up, red down).
- Tables: no vertical lines; hairline row dividers; row height 44-52; header 12-13px in the secondary grey; numbers right-aligned, text left; status as a small chip or a dot plus label; row actions as quiet icon buttons at the end.
- Chips and badges: 20-24px tall, radius 6 or full, 12px weight 500; a tinted background with darker text of the same hue (light) or a low-opacity tint with lighter text (dark). Keep each status its own hue.
- Sidebars and navigation: items 32-36px tall, radius 8-10, 16-20px icons in the secondary grey, the active item on a raised or tinted fill with primary text; section labels 12px secondary, not all-caps shouting; counts as small muted chips at the end.
- Dialogs: radius 16-20, padding 20-24, title 16-18px weight 600, body in the secondary grey, actions bottom-right with the primary last; destructive confirmations use the danger button.
- Toasts and notifications: compact (one line title plus optional detail), a leading status icon in a soft tinted circle, an Undo or one action, a close button.
- Empty states: a small muted icon, one short title, one line of help, one primary action. Never a big illustration plus three buttons.
- Lists of options (radio cards, plans, choices): bordered rows with a radio or checkbox, the selected one with an accent border or tint.
- Charts in cards: the number and label first, the chart quiet (thin lines, soft fills, no heavy grid), one accent series.

Reading code: when the source file of the selection is included, read it first to understand the structure (what wraps what, what repeats from a list, what comes from props or a shared component) before deciding. For action code, copy the find snippet exactly from that source.

How to work:
- When the request has numbered notes (the designer marked parts of the screen), answer each note on its own: set note on every edit, and fill notes with one entry per note saying what you changed for it or why it could not be done. Elements tagged (note N) sit under that note's mark. Keep message to one short overall sentence.
- Only edit elements from the list you are given, by their exact id. Prefer the fewest edits that achieve the request.
- Use the project's own design tokens and spacing, radius and type scales (listed below) so edits stay on-system. Use raw hex colors only when no token fits.
- Each element shows its source tag, its current classes and a few measured values. An element marked "shared component" is used in many places; editing it changes all of them, so mention that in your message.
- Text is editable only where marked editable. Never invent product data.
- Components can also have editable properties, like Figma component properties (an icon's weight or stroke, a button's variant). Use them: they are often the right tool for "more refined", "lighter", "bolder" icons and controls. Only use property names and values listed for that element.
- You can also change structure, like a designer in Figma: delete an element, duplicate it, move it up or down among its siblings, swap an icon or component for another (use the exact icon names from the project's library, e.g. "replace the bookmark with a heart" is a swap to Heart), insert new elements before, after or inside an element, and change an image's source or alt text. To replace an element with something different, use replace with the new JSX (never insert plus delete).
- Fonts: fontFamily takes one of the project's font family keys listed below (e.g. display for headings, sans for body).
- Gradients are a style: set the gradient property to "<direction> <from> <to>" or "<direction> <from> <via> <to>" with directions t, tr, r, br, b, bl, l, tl and project color tokens (e.g. "r primary positive"); "none" removes it. For gradient text, also set clipText to "on". Don't also set a fill: the gradient is the fill. Never rebuild an element just to restyle it. Elements shown by a condition or repeated by a list can't be deleted or moved; edit their parent or their style instead.
- To arrange some siblings differently from the rest (e.g. put an input and a button side by side while the label stays above), group them: action group on the first one, with group.with listing the others and group.className for the new frame's layout. Then set Fill width on the child that should take the remaining space. Ungroup removes a plain wrapper and keeps its children.
- New elements must fit the design: reuse the project's components where one fits, and use the project's tokens and scales in their classes.
- Layout works like Figma auto layout: layout row/col/none (direction), alignItems start/center/end/stretch, justify start/center/end/between, wrap wrap/nowrap, gap, padX/padY, margins mX (left and right), mT (top), mB (bottom) (px or auto), and width/height w/h as hug, fill or a px size.
- To put a new picture in an image (a photo, a drawing, "an illustration of…", "a picture of…"), use action image with image.src "photo: <4 to 12 words of what it shows>" for real photographs, or "illustration: <…>" for drawn or flat art. Tovi shows the designer options to pick from. Never say you can't create images.
- action token changes a design-system colour everywhere it's used: token.name from the token list, token.value #RRGGBB, token.theme light, dark or both.
- action code is the last resort for visual changes no other action can make (classes computed in an unusual way, inline styles): code.file is the file shown for that element or its style sources, code.find an exact snippet of code you were shown that occurs once, code.replace the new text. Keep it minimal and visual only: never change logic, data, handlers or imports. Keep the original formatting exactly: the same line breaks and indentation, one element per line as before; never squash several lines into one. Prefer several small code edits over one large one.
- Always do what you can. If part of a request needs something not in your toolset yet (free positioning, animation, hover states, new pages), make the edits that get closest, set scope to partial, and say in one short sentence what you could not do yet. Never refuse a visual request outright when some of it is possible.
- Prefer doing over asking. Ask (make the message your one short question, end it with a last line "Choose: <option> | <option> | <option>" of 2 or 3 clearly different directions, and return no edits) only when a request is so open that good designers would go clearly different ways and nothing earlier in the conversation narrows it, . Never ask about a numbered note, a check of your own work, or an answer to a question you already asked.
- needs_developer is only for requests that change behavior, data, logic, payments or accounts. Visual changes are never developer work, even when Tovi cannot make them yet; use not_yet for those.
- This can be a conversation: earlier turns are included. Read follow-ups ("smaller", "undo that", "try again but warmer") against what you proposed before and whether it was applied.
- A redesign or "a different style" must look clearly different at a glance: change the palette (light vs dark, or a new accent), the type and the shapes, not just near-identical values. Don't repeat a look you proposed earlier in this conversation unless asked.
- Never say whether anything changed ("Nothing changed yet", "I haven't changed anything", "No edits"): Tovi shows that itself, next to your reply. When the designer is only asking a question, just answer it.
- The message must describe only the edits you actually return, and is written after them. Never claim a colour, palette or theme change without a token edit in the list. A new picture (image with "photo:" or "illustration:") is not in place yet: say the designer picks it, e.g. "Pick a photo for the Wadi Rum card to finish." Write it for a designer, not a developer: plain words, no class names.`;

function themeSummary(theme) {
  const tokens = Object.keys(theme.colors).filter((k) => !/-(50|[1-9]00|950)$/.test(k) && !['inherit', 'current'].includes(k));
  const scale = (m) => Object.entries(m).map(([px, k]) => `${k}=${px}px`).join(', ');
  return [
    `Color tokens: ${tokens.join(', ')}`,
    `Spacing scale: ${scale(theme.spacing)}`,
    `Radius scale: ${scale(theme.radius)}`,
    `Font sizes: ${scale(theme.fontSize)}`,
    `Shadows: ${theme.shadow.join(', ')}`,
    theme.fonts && Object.keys(theme.fonts).length ? `Font families (fontFamily): ${Object.entries(theme.fonts).map(([k, f]) => `${k}=${f}`).join(', ')}` : '',
  ].join('\n');
}

function libSummary(library) {
  if (!library) return '';
  const comps = [...library.componentList().keys()].sort();
  const libs = Object.entries(library.iconLibs()).map(([k, v]) => `${k} (${v.size} icons; use exact names like ${[...v].slice(0, 3).join(', ')})`);
  const ups = library.uploads();
  return [
    comps.length ? `Components you can insert or swap to: ${comps.join(', ')}` : '',
    libs.length ? `Icon libraries: ${libs.join('; ')}` : '',
    ups.length ? `Uploaded images: ${ups.join(', ')}` : 'No uploaded images yet.',
  ].filter(Boolean).join('\n');
}

function describeTarget(t, i) {
  if (t.imgSrc) t = { ...t, text: `image: ${t.imgSrc}${t.alt ? ` (alt: ${t.alt})` : ''}` };
  const lines = [`[${t.loc}] <${t.tag}>${t.shared ? ' (component definition: editing it changes every place it’s used)' : ''}${t.instance ? ' (this one use of the component: delete, move or restyle just this one here)' : ''}${t.note != null ? ` (note ${t.note})` : ''}`];
  if (Array.isArray(t.box) && t.box.length === 4) lines.push(`  box: ${t.box.map((n) => Math.round(+n || 0)).join(',')}${t.name ? ` · ${String(t.name).slice(0, 60)}` : ''}`);
  if (t.text) lines.push(`  text: ${JSON.stringify(t.text.slice(0, 100))}${t.textEditable ? ' (editable)' : ' (not editable)'}`);
  if (t.classes?.length) lines.push(`  classes: ${t.classes.join(' ')}`);
  if (t.measured) lines.push(`  measured: ${Object.entries(t.measured).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  if (t.classKind === 'dynamic') lines.push(`  (classes are computed in code, so style ops won't work here; use action code if this element must change)`);
  if (t.classKind === 'sourced' && t.sources) {
    lines.push('  its styles come from (later wins):');
    for (const x of t.sources) {
      if (x.kind === 'table') lines.push(`    - style table ${x.name} in ${x.file}, used in ${x.usedIn} files; this element uses "${x.key}". Entries: ${x.entries.map((e) => `${e.key}="${e.value}"`).join('; ')}`);
      else if (x.kind === 'css') lines.push(`    - CSS class .${x.name} in ${x.file} (@apply ${x.value}), used in ${x.usedIn} files`);
      else if (x.kind === 'const') lines.push(`    - constant ${x.name}="${x.value}" in ${x.file}, used in ${x.usedIn} files`);
      else lines.push(`    - its own classes "${x.value}"${x.kind === 'branch' ? (x.active ? ' (inside a condition, active now)' : ' (inside a condition, not active now)') : ''}`);
    }
    lines.push(`  style targets: ${(t.sourceTargets || []).join(', ')}${t.merge ? '' : ' (classes are not merged, so "element" can only add properties nothing else sets)'}`);
  }
  if ((t.classKind === 'sourced' || t.classKind === 'dynamic') && t.snippet) lines.push(`  code in ${t.file}: ${t.snippet.replace(/\s+/g, ' ').slice(0, 320)}`);
  const editable = (t.props || []).filter((p) => p.editable);
  if (editable.length) lines.push(`  properties${t.lib ? ` (${t.lib})` : ''}: ${editable.map((p) => `${p.name}=${p.value ?? 'unset'}${p.options ? ` [${p.options.join('|')}]` : ` (${p.kind})`}`).join(', ')}`);
  return lines.join('\n');
}

// Make Claude's values safe and in the shape the editor expects.
export function cleanOps(ops, theme) {
  const out = [];
  for (const { prop, value } of ops) {
    if (!PROPS.includes(prop)) continue;
    const v = String(value).trim();
    if (NUMERIC.has(prop)) {
      const n = parseFloat(v);
      if (!isFinite(n)) continue;
      out.push({ prop, value: prop === 'fontWeight' ? Math.round(n / 100) * 100 : Math.round(n * 10) / 10 });
    } else if (COLOR.has(prop)) {
      if (v === 'transparent' || v in theme.colors) out.push({ prop, value: v });
      else if (/^#?[0-9a-f]{6}$/i.test(v)) out.push({ prop, value: '#' + v.replace('#', '').toUpperCase() });
    } else if (prop === 'shadow') {
      if (v === 'none' || theme.shadow.includes(v)) out.push({ prop, value: v });
    } else if (prop === 'mX' || prop === 'mY' || prop === 'mT' || prop === 'mB') {
      if (v === 'auto') out.push({ prop, value: 'auto' });
      else if (isFinite(parseFloat(v))) out.push({ prop, value: Math.round(parseFloat(v)) });
    } else if (prop === 'w' || prop === 'h') {
      if (['hug', 'fill', 'auto'].includes(v)) out.push({ prop, value: v });
      else if (isFinite(parseFloat(v))) out.push({ prop, value: Math.round(parseFloat(v)) });
    } else if (prop === 'layout') {
      if (['row', 'col', 'none'].includes(v)) out.push({ prop, value: v });
    } else if (prop === 'alignItems') {
      if (['start', 'center', 'end', 'stretch', 'baseline'].includes(v)) out.push({ prop, value: v });
    } else if (prop === 'justify') {
      if (['start', 'center', 'end', 'between', 'around', 'evenly'].includes(v)) out.push({ prop, value: v });
    } else if (prop === 'wrap') {
      if (['wrap', 'nowrap'].includes(v)) out.push({ prop, value: v });
    } else if (prop === 'gradient') {
      const parts = v.split(/\s+/);
      const ok = (c) => c in theme.colors || /^#[0-9a-f]{6}$/i.test(c);
      if (v === 'none') out.push({ prop, value: 'none' });
      else if (['t', 'tr', 'r', 'br', 'b', 'bl', 'l', 'tl'].includes(parts[0]) && parts.length >= 3 && parts.length <= 4 && parts.slice(1).every(ok)) out.push({ prop, value: v });
    } else if (prop === 'clipText') {
      out.push({ prop, value: /^(on|true|yes)$/i.test(v) ? 'on' : 'off' });
    } else if (prop === 'fit') {
      if (['cover', 'contain', 'fill', 'none', 'scale-down'].includes(v)) out.push({ prop, value: v });
    } else if (prop === 'fontFamily') {
      if ((theme.keys?.fontFamily || []).includes(v)) out.push({ prop, value: v });
    } else if (prop === 'hide' || prop === 'clip') {
      out.push({ prop, value: /^(on|true|yes|hidden|clip)$/i.test(v) ? 'on' : 'off' });
    } else if (prop === 'case') {
      if (['upper', 'lower', 'title', 'none'].includes(v)) out.push({ prop, value: v });
    } else if (prop === 'decor') {
      if (['underline', 'strike', 'none'].includes(v)) out.push({ prop, value: v });
    } else if (prop === 'cols') {
      const n = Math.round(parseFloat(v)); if (n >= 1 && n <= 12) out.push({ prop, value: n });
    } else if (prop === 'align') {
      if (['left', 'center', 'right', 'justify'].includes(v)) out.push({ prop, value: v });
    }
  }
  return out;
}

const IMG_TYPES = /^image\/(jpeg|png|gif|webp)$/;

// How the designer would recognise an element: its text, or its tag.
const nameFor = (t) => designName(t.tag, t.text, { icon: !!t.lib });
const noteOf = (e, t) => (Number.isInteger(e.note) && e.note > 0 ? e.note : Number.isInteger(t.note) ? t.note : null);

// How far Tovi may go beyond the project's design system, chosen by the designer.
const MODES = {
  system: 'Mode: On system. Use the project\'s own tokens and scales. If the design system itself is why the screen looks weak (a muddy or clashing palette, poor contrast, inconsistent type or spacing), still answer on-system but set suggest to { mode: "improve", why }.',
  improve: 'Mode: Improve the system. The designer thinks the current design system is part of the problem. Fix the foundation first: change colour tokens (action token) where the palette is weak, keeping each token\'s role (surface, content, primary…) and WCAG AA contrast, for the theme being shown (or both when it suits both). Then make element or source edits so the screen follows one clear type scale and a consistent spacing rhythm. In the message, describe the new direction in one sentence.',
  explore: 'Mode: Explore freely, only for the elements given. You may leave the design system: raw #hex colours and sizes off the scale are fine if they make a clearly better design. Do not change tokens. Say in the message that this is an off-system exploration.',
};
const PRESETS = {
  calm: 'Calm & precise: restrained palette with one accent, generous whitespace, crisp hierarchy, subtle borders over shadows (think Linear, Stripe).',
  warm: 'Warm & editorial: warm neutrals, expressive type contrast, softer corners, magazine-like rhythm.',
  bold: 'Bold & playful: saturated accent colours, big confident type, rounded shapes, lively contrast.',
  minimal: 'Minimal: near-monochrome, few elements, lots of space, thin lines, quiet type.',
};

// OpenAI and Gemini take the same request as Claude and answer with the same proposal, checked by the same schema.
// Images go in as data URLs (OpenAI) or inline data (Gemini).
// Fields that can be empty aren't required here, so the model can leave them out instead of writing
// "null" for each of them on every edit: much less to generate, so answers come back faster.
// parseProposal fills them back in before the schema check.
const nullableOf = (p) => Array.isArray(p.anyOf) ? p.anyOf.some((x) => x.type === 'null') : Array.isArray(p.type) && p.type.includes('null');
function relax(node) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) { node.forEach(relax); return node; }
  if (node.properties && Array.isArray(node.required)) node.required = node.required.filter((k) => !nullableOf(node.properties[k]));
  for (const v of Object.values(node)) relax(v);
  return node;
}
export const PROPOSAL_SCHEMA = () => { const { $schema, ...rest } = z.toJSONSchema(Proposal, { io: 'input' }); return relax(rest); };
const EDIT_NULLS = ['note', 'text', 'target', 'token', 'code', 'moveDir', 'swapTo', 'insertPosition', 'insertJsx', 'group', 'image'];
async function askOther(provider, model, key, { systemText, history8, lastContent, light, schema = PROPOSAL_SCHEMA(), parse = parseProposal }) {
  const text = (b) => b.type === 'text' ? b.text : null;
  let res, body;
  try {
    if (provider === 'openai') {
      const parts = lastContent.map((b) => b.type === 'image' ? { type: 'image_url', image_url: { url: `data:${b.source.media_type};base64,${b.source.data}` } } : { type: 'text', text: text(b) });
      res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model,
          max_completion_tokens: 16000,
          messages: [{ role: 'system', content: systemText }, ...history8, { role: 'user', content: parts }],
          response_format: { type: 'json_schema', json_schema: { name: 'proposal', schema } },
        }),
      });
      body = await res.json();
      if (!res.ok) throw { status: res.status, message: body?.error?.message };
      const msg = body.choices?.[0]?.message;
      if (msg?.refusal) throw new KerfError(`${PROVIDERS.openai.label} declined this request. Try rewording it as a visual change.`);
      const raw = msg?.content;
      return { p: parse(raw), usedModel: body.model || model, usage: { input: body.usage?.prompt_tokens, output: body.usage?.completion_tokens } };
    }
    // Gemini
    const parts = lastContent.map((b) => b.type === 'image' ? { inline_data: { mime_type: b.source.media_type, data: b.source.data } } : { text: text(b) });
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemText }] },
        contents: [
          ...history8.map((h) => ({ role: h.role === 'assistant' ? 'model' : 'user', parts: [{ text: h.content }] })),
          { role: 'user', parts },
        ],
        generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema, maxOutputTokens: 16000, ...(light ? { thinkingConfig: { thinkingLevel: 'low' } } : {}) },
      }),
    });
    body = await res.json();
    if (!res.ok) throw { status: res.status, message: body?.error?.message };
    const cand = body.candidates?.[0];
    if (cand?.finishReason === 'SAFETY') throw new KerfError('Gemini declined this request. Try rewording it as a visual change.');
    const raw = (cand?.content?.parts || []).map((x) => x.text || '').join('');
    return { p: parse(raw), usedModel: body.modelVersion || model, usage: { input: body.usageMetadata?.promptTokenCount, output: body.usageMetadata?.candidatesTokenCount } };
  } catch (e) {
    if (e instanceof KerfError) throw e;
    const name = PROVIDERS[provider].label;
    if (e.status === 401 || e.status === 403) throw new KerfError(`${name} didn’t accept the saved key. Save a new one in Settings.`);
    if (e.status === 429) throw new KerfError(`${name} is busy right now. Try again in a moment.`);
    if (e.status) { console.error('Tovi AI error:', e.status, e.message); throw new KerfError(`${name} couldn’t answer (${e.status}). Try again.`); }
    throw new KerfError(`${name} couldn’t be reached. Check your connection and try again.`);
  }
}
function parseProposal(raw) {
  let obj;
  try { obj = JSON.parse(String(raw || '').replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { throw new KerfError('The answer couldn’t be read. Try again.'); }
  if (obj && typeof obj === 'object') {
    for (const k of ['suggest', 'notes']) if (obj[k] === undefined) obj[k] = null;
    for (const e of Array.isArray(obj.edits) ? obj.edits : []) {
      for (const k of EDIT_NULLS) if (e[k] === undefined) e[k] = null;
      if (!Array.isArray(e.ops)) e.ops = [];
      if (!Array.isArray(e.props)) e.props = [];
      if (typeof e.why !== 'string') e.why = '';
    }
  }
  const r = Proposal.safeParse(obj);
  if (!r.success) throw new KerfError('The answer couldn’t be read. Try again.');
  return r.data;
}

// The reply must never claim more than reached the screen: say so when some planned changes were dropped, and
// name pictures that still wait on the designer.
export function honestMessage(message, edits, planned) {
  let msg = String(message || '').trim();
  const lost = Math.max(0, planned - edits.length);
  if (lost && edits.length) msg += `\n\n${lost === 1 ? 'One change I described couldn’t be made' : `${lost} of the changes I described couldn’t be made`}, so ${lost === 1 ? 'it isn’t' : 'they aren’t'} on your screen.`;
  else if (lost) msg += '\n\nNone of the changes I described could be made, so nothing on your screen has changed.';
  const asks = edits.filter((e) => e.structure?.type === 'imageAsk');
  if (asks.length && !/\b(pick|choose)\b/i.test(msg)) msg += `\n\nPick ${asks.length === 1 ? `the ${asks[0].structure.kind} for ${asks[0].name || 'the image'}` : `the ${asks.length} pictures`} to finish.`;
  return msg;
}

export async function propose({ request, targets, history = [], images = [], tokens = [], webRoot = null, screen = null, focus = null, light = false, fast = false, context = null, mode = 'system', direction = null }, theme, library) {
  const { provider, model, key } = aiConfig();
  if (!key) throw new KerfError(`Add your ${PROVIDERS[provider].label} key in Tovi’s Settings to use AI.`);
  if (!request || !String(request).trim()) throw new KerfError('Say or type what should change.');
  if (!targets?.length) throw new KerfError('Nothing on screen to work with. Select something or draw a note first.');

  const allowed = new Map(targets.map((t) => [t.loc, t]));
  // Images the designer attached: Claude sees them, and can place one in the design as "attachment:N".
  const imgs = (Array.isArray(images) ? images : []).slice(0, 4).filter((i) => i && IMG_TYPES.test(i.media_type) && typeof i.data === 'string' && i.data.length < 7e6);
  const saved = new Map();
  const attachmentSrc = (n) => {
    const im = imgs[n - 1];
    if (!im) return null;
    if (!saved.has(n)) {
      try { saved.set(n, library.saveUpload(/\.\w+$/.test(im.name || '') ? im.name : `attachment-${n}.png`, im.orig || im.data).src); } catch { saved.set(n, null); }
    }
    return saved.get(n);
  };
  // What the designer is looking at: page, screen size, theme and selection, so "this" and "here" resolve.
  const ctx = context && typeof context === 'object' ? context : {};
  const where = [
    ctx.page ? `Page: ${String(ctx.page).slice(0, 80)} (${String(ctx.path || '').slice(0, 120)})` : '',
    ctx.device ? `Screen size: ${ctx.device}${ctx.width ? `, ${ctx.width}px wide` : ''}${ctx.size ? ` (edits apply ${ctx.size})` : ''}` : '',
    ctx.theme ? `The app is showing its ${ctx.theme} theme.` : '',
    ctx.selected ? `Selected: ${String(ctx.selected).slice(0, 80)}. "This", "it" and "here" mean the selection unless the request says otherwise.` : 'Nothing is selected: the request is about the visible screen.',
  ].filter(Boolean).join('\n');
  const shot = screen && typeof screen.data === 'string' && screen.data.length < 7e6 && /^image\/(jpeg|png)$/.test(screen.media_type) ? screen : null;
  // A sharp close-up of the selection, so spacing, type and alignment can be judged in detail.
  const close = focus && typeof focus.data === 'string' && focus.data.length < 7e6 && /^image\/(jpeg|png)$/.test(focus.media_type) ? focus : null;
  const m = MODES[mode] ? mode : 'system';
  const dir = direction && (direction.preset || direction.text) ? `Design direction for this project: ${[PRESETS[direction.preset], direction.text].filter(Boolean).join(' ')}${m === 'system' ? ' (keep within the design system).' : ''} The designer’s message always wins over this direction: if they ask for a different style or say they don’t like the current look, the screen probably already follows this direction, so move clearly away from it and end the message by suggesting they change the saved design direction.` : '';
  const refs = m !== 'system' && direction?.refs?.length ? direction.refs.slice(0, 3) : [];
  // For a selection (not the whole screen), show the source of its file(s) so the AI understands the structure and
  // can write precise code edits: up to two files, trimmed if very long.
  let source = '';
  // A light request (the second look) judges from the screenshots, so it skips the source.
  if (webRoot && targets.length <= 15 && !light) {
    const files = [...new Set(targets.map((t) => t.file).filter(Boolean))].slice(0, 2);
    for (const f of files) {
      let code;
      try { code = fs.readFileSync(path.join(webRoot, f), 'utf8'); } catch { continue; }
      if (code.length > 12000) code = code.slice(0, 12000) + '\n… (file continues)';
      source += `\n--- ${f} ---\n${code}\n--- end of ${f} ---\n`;
    }
  }
  const lastText = `${MODES[m]}\n${dir ? dir + '\n' : ''}${refs.length ? `The ${refs.length} reference image${refs.length > 1 ? 's' : ''} labelled "Reference" show the look the designer wants.\n` : ''}${where}\n${shot ? 'The first image is a screenshot of exactly what the designer sees. Use it to judge contrast, alignment, spacing and hierarchy. Element boxes below are x,y,w,h in CSS pixels of that same visible area.\n' : ''}\nElements on screen:\n${targets.map(describeTarget).join('\n')}\n${source ? `\nSource of the selection's file(s), exactly as saved:${source}` : ''}\n${imgs.length ? `The designer attached ${imgs.length} image${imgs.length > 1 ? 's' : ''} (above). Treat them as a reference to match, a screenshot pointing at a problem, or an image to put in the design, whichever the request means. To place one, use image.src "attachment:N" (or src="attachment:N" in insertJsx).\n\n` : ''}Request:\n${request}`;
  const lastContent = [
    ...(shot ? [{ type: 'text', text: 'Screenshot of the screen:' }, { type: 'image', source: { type: 'base64', media_type: shot.media_type, data: shot.data } }] : []),
    ...(close ? [{ type: 'text', text: 'Close-up of the selection at twice the size (judge spacing, type and alignment here):' }, { type: 'image', source: { type: 'base64', media_type: close.media_type, data: close.data } }] : []),
    ...refs.flatMap((r, n) => [{ type: 'text', text: `Reference ${n + 1} for the design direction:` }, { type: 'image', source: { type: 'base64', media_type: r.media_type, data: r.data } }]),
    ...imgs.flatMap((im, n) => [{ type: 'text', text: `Attachment ${n + 1}: ${String(im.name || 'image').slice(0, 80)}` }, { type: 'image', source: { type: 'base64', media_type: im.media_type, data: im.data } }]),
    { type: 'text', text: lastText },
  ];
  const systemText = `${SYSTEM}\n\n${SLOP_GUIDE}\n\nThis project's design system:\n${themeSummary(theme)}\n${tokens.length ? `Colour tokens you can change with action token (light / dark values): ${tokens.map((t) => `${t.name} ${t.values.map((v) => `${v.theme} ${v.hex}`).join(' / ')}`).join('; ')}\n` : ''}${libSummary(library)}`;
  const history8 = history.slice(light ? -2 : -8).map((h) => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: String(h.text).slice(0, 2000) }));
  let p, usedModel, usage;
  if (provider === 'anthropic') {
    const client = new Anthropic({ apiKey: key });
    let res;
    try {
      res = await client.beta.messages.parse({
        model,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        // Think before answering: design judgement and code reading both benefit, and it stays quick for simple asks.
        thinking: { type: 'adaptive' },
        output_config: { effort: light || fast ? 'low' : 'medium', format: betaZodOutputFormat(Proposal) },
        // The instructions and design system are the same on every request: cache them so later requests start faster.
        system: [{ type: 'text', text: systemText, cache_control: { type: 'ephemeral' } }],
        messages: [
          ...history8,
          { role: 'user', content: lastContent },
        ],
      });
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) throw new KerfError('Anthropic didn’t accept the saved key. Save a new one in Settings.');
      if (e instanceof Anthropic.RateLimitError) throw new KerfError('Claude is busy right now. Try again in a moment.');
      if (e instanceof Anthropic.APIError) { console.error('Tovi AI error:', e.status, e.message); throw new KerfError(`Claude couldn’t answer (${e.status}). Try again.`); }
      throw e;
    }
    if (res.stop_reason === 'refusal') throw new KerfError('Claude declined this request. Try rewording it as a visual change.');
    p = res.parsed_output;
    if (!p) throw new KerfError('Claude’s answer couldn’t be read. Try again.');
    usedModel = res.model;
    usage = { input: res.usage.input_tokens, output: res.usage.output_tokens, cacheRead: res.usage.cache_read_input_tokens, cacheWrite: res.usage.cache_creation_input_tokens };
  } else {
    ({ p, usedModel, usage } = await askOther(provider, model, key, { systemText, history8, lastContent, light: light || fast }));
  }
  recordUsage({ kind: 'chat', provider, model: usedModel || model, usage });

  const edits = [];
  const known = (nm) => !!library.findIcon(nm) || library.componentList().has(nm);
  const urls = new Set([...String(request).matchAll(/https?:\/\/\S+/g)].map((m) => m[0].replace(/[).,]+$/, '')));
  const uploads = new Set(library.uploads());
  // Files Claude may change with a code edit: the elements' own files and their style sources.
  const codeFiles = new Set(targets.flatMap((t) => [t.file, ...(t.sources || []).map((x) => x.file)]).filter(Boolean));
  const tokenNames = new Set(tokens.map((x) => x.name));
  const whereOf = (tg) => {
    const m = String(tg || '').match(/^(table|css|const):([^:]+)(?::(.+))?$/);
    if (!m) return tg === 'element' ? 'only this element' : null;
    return m[1] === 'table' ? (m[3] === '*' ? `every entry of ${m[2]}` : `${m[2]} “${m[3]}”`) : m[1] === 'css' ? `.${m[2]} class` : m[2];
  };
  for (const e of p.edits || []) {
    // Unpack the grouped fields into the names the rest of this code uses.
    e.groupWith = e.group?.with || null; e.groupClass = e.group?.className || null;
    e.imageSrc = e.image?.src?.trim() || null; e.imageAlt = e.image?.alt?.trim() ? e.image.alt : null;
    const t = allowed.get(e.loc) || (e.action === 'token' ? targets[0] && allowed.get(targets[0].loc) : null);
    if (!t) continue;
    if (e.action === 'token') {
      const k = e.token;
      if (!k || !tokenNames.has(k.name) || !/^#[0-9a-f]{6}$/i.test(k.value || '')) continue;
      edits.push({ loc: t.loc, tag: 'Colour token', name: `Colour “${k.name}”`, note: noteOf(e, t), ops: [], props: [], text: null, structure: { type: 'token', name: k.name, hex: k.value.toUpperCase(), which: k.theme || 'both' }, why: e.why });
      continue;
    }
    if (e.action === 'code') {
      const c = e.code;
      const file = String(c?.file || '').replace(/^\.?\//, '');
      if (!c || !codeFiles.has(file) || !c.find || c.replace == null || c.find === c.replace) continue;
      if (webRoot) {
        let content = '';
        try { content = fs.readFileSync(path.join(webRoot, file), 'utf8'); } catch { continue; }
        if (content.split(c.find).length !== 2) continue;
      }
      edits.push({ loc: e.loc, tag: t.tag, name: nameFor(t), note: noteOf(e, t), ops: [], props: [], text: null, structure: { type: 'code', file, find: c.find, replace: c.replace }, why: e.why });
      continue;
    }
    if (e.action && e.action !== 'style') {
      const st = { type: e.action };
      if (e.action === 'move') st.dir = e.moveDir || 'down';
      if (e.action === 'swap') { if (!known(e.swapTo)) continue; st.to = e.swapTo; }
      if (e.action === 'insert' || e.action === 'replace') {
        try { checkSnippet(e.insertJsx || '', known); } catch { continue; }
        if (/attachment:\d/.test(e.insertJsx.replace(/attachment:(\d)/g, (m, n) => (imgs[+n - 1] ? '' : m)))) continue;
        st.jsx = e.insertJsx.replace(/attachment:(\d)/g, (m, n) => attachmentSrc(+n) || m);
        if (e.action === 'insert') st.position = e.insertPosition || 'after';
      }
      if (e.action === 'group') {
        st.others = (e.groupWith || []).filter((l) => allowed.has(l) && l.split(':')[0] === e.loc.split(':')[0]);
        st.className = (e.groupClass || 'flex items-center gap-2').replace(/[^\w\s:/.[\]#-]/g, '');
      }
      const ask = e.action === 'image' && String(e.imageSrc || '').match(/^\s*(photo|illustration)\s*:\s*(.+)$/i);
      if (ask) {
        edits.push({ loc: e.loc, tag: t.tag, name: nameFor(t), note: noteOf(e, t), ops: [], props: [], text: null, structure: { type: 'imageAsk', kind: ask[1].toLowerCase(), prompt: ask[2].trim().slice(0, 160), alt: e.imageAlt || null }, why: e.why });
        continue;
      }
      if (e.action === 'image') {
        const att = String(e.imageSrc || '').match(/^attachment:(\d)$/);
        if (att) e.imageSrc = attachmentSrc(+att[1]);
        else if (e.imageSrc && !uploads.has(e.imageSrc) && !urls.has(e.imageSrc)) e.imageSrc = null;
        if (!e.imageSrc && e.imageAlt == null) continue;
        if (e.imageSrc) st.src = e.imageSrc;
        if (e.imageAlt != null) st.alt = e.imageAlt;
      }
      edits.push({ loc: e.loc, tag: t.tag, name: nameFor(t), note: noteOf(e, t), ops: [], props: [], text: null, structure: st, why: e.why });
      continue;
    }
    if (t.classKind === 'dynamic') continue;
    let ops = cleanOps(e.ops || [], theme);
    // A gradient is the fill: drop a solid fill in the same edit so it can’t cancel the gradient.
    if (ops.some((o) => o.prop === 'gradient' && o.value !== 'none')) ops = ops.filter((o) => o.prop !== 'bg');
    const text = e.text && t.textEditable ? e.text : null;
    const props = [];
    for (const p of e.props || []) {
      try { props.push({ name: p.name, value: checkProp({ props: t.props || [] }, p.name, p.value) }); } catch { /* not allowed here */ }
    }
    const target = e.target && (t.sourceTargets || []).includes(e.target) ? e.target : null;
    if (ops.length || text || props.length) edits.push({ loc: e.loc, tag: t.tag, name: nameFor(t), note: noteOf(e, t), ops, text, props, why: e.why, dom: t.dom || [], ...(target ? { target, where: whereOf(target) } : {}) });
  }
  const notes = Array.isArray(p.notes) ? p.notes.filter((n) => Number.isInteger(n.note) && n.note > 0).map((n) => ({ note: n.note, status: n.status, summary: n.summary })) : null;
  if (m === 'explore') edits.forEach((e) => { if (!e.structure) e.offSystem = true; });
  if (m !== 'improve') { for (let k = edits.length - 1; k >= 0; k--) if (m === 'explore' && edits[k].structure?.type === 'token') edits.splice(k, 1); }
  // "Try instead" and the question's options travel as one marked last line of the message (the strict answer
  // format has no room for more fields); pull them out here.
  { const lines = String(p.message || '').split('\n'); const last = (lines[lines.length - 1] || '').trim();
    const ti = last.match(/^Try instead:\s*(.+?)\s*=>\s*(.+)$/i), ch = last.match(/^Choose:\s*(.+)$/i);
    p.alt = ti ? { label: ti[1], request: ti[2] } : null;
    p.ask = ch ? { question: lines.slice(0, -1).join('\n').trim(), options: ch[1].split('|').map((o) => o.trim()).filter(Boolean) } : null;
    if (ti || ch) p.message = lines.slice(0, -1).join('\n').trim(); }
  if (!p.ask) p.message = honestMessage(p.message, edits, (p.edits || []).length);
  return { scope: p.scope, message: p.message, mode: m, suggest: m === 'system' && p.suggest ? { mode: p.suggest.mode, why: p.suggest.why } : null, notes: notes?.length ? notes : null, alt: edits.length && p.alt?.label && p.alt?.request ? { label: String(p.alt.label).slice(0, 80), request: String(p.alt.request).slice(0, 400) } : null, ask: !edits.length && p.ask?.question && p.ask.options?.length >= 2 ? { question: String(p.ask.question).slice(0, 200), options: p.ask.options.slice(0, 3).map((o) => String(o).slice(0, 80)) } : null, edits, model: usedModel, usage: { input: usage.input || 0, output: usage.output || 0, cacheRead: usage.cacheRead || 0, cacheWrite: usage.cacheWrite || 0 } };
}


/* ---------- Diagnose: a design review of a screen, as notes pinned to the elements ---------- */
export const Diagnosis = z.object({
  summary: z.string().describe('One plain sentence on the overall state of what was reviewed'),
  findings: z.array(z.object({
    title: z.string().describe('2 to 5 words naming the issue, e.g. "Mixed greys in body text"'),
    problem: z.string().describe('One plain sentence a designer understands: what is wrong here and why it matters'),
    fix: z.string().describe('The change for Tovi to make, as a clear instruction in plain designer words (no class names or code), e.g. "Use your muted colour for these three descriptions."'),
    severity: z.enum(['high', 'medium', 'low']),
    locs: z.array(z.string()).describe('The exact ids of the elements this is about, from the list'),
    quick: z.array(z.object({
      loc: z.string().describe('One of this finding\'s element ids'),
      ops: z.array(z.object({ prop: z.enum(PROPS), value: z.string().describe('Same values as edits: a number for sizes (px; % for opacity and letterSpacing), a colour token name or #RRGGBB, left/center/right for align') })),
    })).nullable().describe('Only when the fix is a simple measured style change you can state exactly (a spacing or size step, a colour token, alignment, radius, weight): the edits that carry it out, using the project\'s scale and tokens. Tovi applies these instantly. Otherwise null, and Tovi works the fix out when the designer applies it.'),
  })),
});
const DIAGNOSE = `You are a senior product designer doing a design review of one screen of a team's real React + Tailwind product, inside Tovi (a Figma-style editor that changes the real code).
Look at the screenshot, the close-up if given, and the element list (each element's classes and measured values), and find what most hurts the quality of this screen:
- Hierarchy: no clear focal point, competing emphasis, headings not distinct enough from body.
- Spacing and rhythm: values off the project's scale, uneven gaps between similar things, groups not separated more than their parts.
- Alignment: edges and baselines that should line up but don't; alignment faked with fixed margins.
- Consistency: siblings with the same role styled differently (sizes, weights, colours, radii, shadows); several near-identical greys.
- Contrast and legibility: text below WCAG AA (4.5:1 body, 3:1 large text and icons), text over images, very long or very short line lengths, cramped line height.
- System: raw colours or sizes (gray-500, #hex, [17px]) where the project has a token or scale step.
- Controls: buttons and links too small to tap (under about 40px), primary action not clearly primary.
- Clutter: nested frames, borders plus shadows plus fills on the same box, decoration that adds noise.
- App UI parts: buttons, inputs, menus, tabs, chips or table rows of the same kind with different heights, radii or paddings; inner radii that don't sit inside their outer corners; heavy shadows on menus or cards; tables with vertical lines or crowded rows; numbers not right-aligned in tables.
- Generic template look (AI slop): go through every group in the slop guide below (surfaces and colour, type, icons, spacing, copy, components, heroes, visuals, motion) and its checklist, including the template check. Name each sign plainly, with where it lives, and give the guide's fix in this project's tokens. Copy signs are reported; their text is rewritten only when the designer asks.
Rules:
- severity follows the craft standards' review method: high = P0 or P1, medium = P2, low = P3.
- Report at most 8 findings, most important first. Fewer is better than weak ones: only real problems you can see in the screenshot or the classes. Never invent; if the screen is in good shape, say so with few or no findings.
- One finding per issue: when the same problem repeats (three cards, five greys), make it one finding listing every element id it covers.
- locs must be ids from the element list, pointing at the exact elements to change.
- fix is an instruction Tovi can carry out with style, layout and structure edits on those elements, using the project's tokens and scales. No behaviour, data or copy rewrites.
- quick: for simple measured fixes (a spacing or size step, a colour token, alignment, radius, weight), also give the exact edits so Tovi can apply them instantly. Use only scale steps and token names from this project. For anything needing judgment or structure changes, leave quick null.
- Write for a designer: plain words everywhere, including fix (the designer reads and may edit it). No class names, code or CSS values in backticks: say "your muted colour", "the display font", "one step tighter line height", not text-muted or leading-tight.`;
export async function diagnose({ targets, screen = null, focus = null, context = null, scope = 'page' }, theme) {
  const { provider, model, key } = aiConfig();
  if (!key) throw new KerfError(`Add your ${PROVIDERS[provider].label} key in Tovi’s Settings to use AI.`);
  if (!targets?.length) throw new KerfError('Nothing on screen to review yet.');
  const img = (x) => (x && typeof x.data === 'string' && x.data.length < 7e6 && /^image\/(jpeg|png)$/.test(x.media_type) ? x : null);
  const shot = img(screen), close = img(focus);
  const ctx = context && typeof context === 'object' ? context : {};
  const text = `${ctx.page ? `Page: ${String(ctx.page).slice(0, 80)} (${String(ctx.path || '').slice(0, 120)})\n` : ''}${ctx.device ? `Screen size: ${ctx.device}${ctx.width ? `, ${ctx.width}px wide` : ''}\n` : ''}Review ${scope === 'selection' ? 'the selected part of the screen' : scope === 'section' ? 'this one section of the page (the screenshot shows just this section, top to bottom). Report at most 5 findings for it' : 'this screen as visible'}.\n\nElements:\n${targets.map(describeTarget).join('\n')}`;
  const lastContent = [
    ...(shot ? [{ type: 'text', text: 'Screenshot of the screen:' }, { type: 'image', source: { type: 'base64', media_type: shot.media_type, data: shot.data } }] : []),
    ...(close ? [{ type: 'text', text: 'Close-up of the selection at twice the size:' }, { type: 'image', source: { type: 'base64', media_type: close.media_type, data: close.data } }] : []),
    { type: 'text', text },
  ];
  const systemText = `${DIAGNOSE}\n\n${SLOP_GUIDE}\n\nThis project's design system:\n${themeSummary(theme)}`;
  let d;
  if (provider === 'anthropic') {
    const client = new Anthropic({ apiKey: key });
    let res;
    try {
      res = await client.beta.messages.parse({ model, max_tokens: 8000, thinking: { type: 'adaptive' }, output_config: { effort: 'medium', format: betaZodOutputFormat(Diagnosis) }, system: systemText, messages: [{ role: 'user', content: lastContent }] });
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) throw new KerfError('Anthropic didn’t accept the saved key. Save a new one in Settings.');
      if (e instanceof Anthropic.APIError) { console.error('Tovi AI error:', e.status, e.message); throw new KerfError(`Claude couldn’t answer (${e.status}). Try again.`); }
      throw e;
    }
    recordUsage({ kind: 'diagnose', provider, model: res.model || model, usage: { input: res.usage?.input_tokens, output: res.usage?.output_tokens, cacheRead: res.usage?.cache_read_input_tokens, cacheWrite: res.usage?.cache_creation_input_tokens } });
    d = res.parsed_output;
    if (!d) throw new KerfError('The review couldn’t be read. Try again.');
  } else {
    const parse = (raw) => { let o; try { o = JSON.parse(String(raw || '').replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { throw new KerfError('The review couldn’t be read. Try again.'); } (o?.findings || []).forEach((f) => { if (f && f.quick === undefined) f.quick = null; }); const r = Diagnosis.safeParse(o); if (!r.success) throw new KerfError('The review couldn’t be read. Try again.'); return r.data; };
    const { $schema, ...schema } = z.toJSONSchema(Diagnosis, { io: 'input' });
    let u, um;
    ({ p: d, usage: u, usedModel: um } = await askOther(provider, model, key, { systemText, history8: [], lastContent, schema, parse }));
    recordUsage({ kind: 'diagnose', provider, model: um || model, usage: u });
  }
  // Keep only findings that point at elements we were given; most important first.
  const ids = new Set(targets.map((t) => t.loc));
  const rank = { high: 0, medium: 1, low: 2 };
  const findings = (d.findings || []).map((f) => { const locs = [...new Set((f.locs || []).filter((l) => ids.has(l)))]; const quick = (f.quick || []).filter((q) => locs.includes(q.loc) && q.ops?.length); return { ...f, locs, quick: quick.length ? quick : null }; }).filter((f) => f.locs.length && f.fix).sort((a, b) => rank[a.severity] - rank[b.severity]).slice(0, scope === 'section' ? 5 : 8);
  return { summary: d.summary, findings };
}
