# Tovi: remaining production tasks

Updated 2026-11-16, after P0. Full reasoning per item is in `docs/PRODUCTION-READINESS-AUDIT.md`; what's done is in `docs/PRODUCTION-IMPLEMENTATION-REPORT.md`.

**Status:** P0 done. Next is P1. P2 waits on Tobi's decision about a hosted backend.

## Founder actions (only Tobi can do these)

| Action | Needed for | When |
|---|---|---|
| Restart your running Tovi (start page on :4100) after this branch is merged, so the security fixes take effect. Until then it's still reachable from your Wi-Fi network | P0 in daily use | After merge |
| Decide: merge `kerf/production-readiness` into `main` (opens as a PR when you say so) | Everything | Now |
| Apple Developer account ($99/yr) for a signed, notarised Mac app | 1.1 one-step install | P1 |
| Decide the hosted backend approach (my recommendation: Supabase or a Cloudflare Worker + D1, GitHub-only sign-in) | Accounts, plans, admin | Before P2 |
| Choose a payment provider after the comparison (no accounts created for you) | Billing | P2 |
| Buy/confirm `usetovi.com` and set up `hello@usetovi.com` | Website, invite emails | P3 |
| Review the privacy and terms drafts (ideally with a lawyer) | Public website | P3 |
| OK for one test PR on `squarepegng/northfold-demo` to re-verify a real GitHub hand off with the new staging | Confidence | Any time |

## P1: next

| Task | Blocked by | Notes |
|---|---|---|
| One-step install (1.1): Mac app wrapping today's engine, with a "doctor" check (Node, git, gh + sign-in, Chrome, disk) and GitHub sign-in on GitHub's page | Apple Developer account for signing; can build unsigned first | Add a per-launch secret between the app shell and the local servers |
| Warning before installing a repo you don't own ("this project runs its own setup scripts") | — | |
| Clone into a temp folder then rename (a failed clone no longer counts as "your copy"); `gh repo clone` for private repos | — | |
| Compatibility report (✓/✗ per app in a monorepo) and an app picker | — | Data already in `job.apps` |
| Tailwind v4 (1.7) incl. shadcn on v4 | — | New CSS-first theme reader |
| Next.js with Turbopack (Next 15 `--turbopack`, Next 16 default) | — | Loader via `turbopack.rules`; detect Next's error overlay for auto-undo |
| TypeScript check at hand off (`tsc --noEmit`, blocks only on changed files) | — | |
| Error log with error IDs (`~/Kerf/logs`), redaction of keys/tokens, friendly 500s, opt-in "Report a problem" (local file + pre-filled GitHub issue) | — | Sending reports to a server waits for P2 |
| AI: roll back a whole batch if one edit fails; apply only edits Tovi actually proposed; local usage and cost log; schema-limit regression test | — | No paid calls needed except 1–2 cheap probes |
| Label OpenAI/Gemini "not tested yet" until 1.8 | — | |
| Delete Tovi's copy of a project / clear history (with an unsent-edits guard) | — | |
| Hand off: plain message when `gh pr create` fails; branch-name collision; show "you're on branch kerf/…" | — | |
| Privacy notice before the first AI use and on the hand-off pictures ("don't attach pictures" option) | — | |
| Editor accessibility and states pass (menus by keyboard, dialog focus) | — | Audit, then fix; no redesign |
| `npm audit` advisories in puppeteer-core sub-dependencies | Upstream puppeteer release | Try `overrides`; low practical risk |
| Vendor the icon previews (lucide-static, phosphor) instead of unpkg images | — | Low risk (images only) |

## P2: needs a decision first

Accounts (GitHub sign-in), plans (Free / Pro / Team), billing (checkout, renewals, failed payments, cancel, upgrades), AI allowance and enforcement per user, founder admin (users, paying users, AI spend, revenue, errors). **Blocked by:** Tobi's backend and payment-provider decisions.

## P3

Website deploy as its own Vercel project (root `website/`), domain + HTTPS, real invite backend (set `data-endpoint` on the form), cookie-free analytics, privacy and terms pages, Open Graph/Twitter metadata, favicon, `robots.txt`, `sitemap.xml`, responsive/browser pass, download instructions.

## P4 (later)

Figma match (2.1), states (2.3), visual regression, "used in N places", design-system audit, richer hand-off summaries.

## Verdict

- **Now (after P0):** safe to keep developing and to show in demos. Not yet ready for beta testers on their own machines: they still need a developer to install Node, git and gh, and Tailwind v4 apps can't open.
- **Private beta:** after P1's install, Tailwind v4 and error reports.
- **Paid beta:** after P2.
- **Public launch:** after P2, P3, and verified OpenAI + Gemini (1.8).
