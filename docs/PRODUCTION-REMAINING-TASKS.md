# Tovi: remaining production tasks

Updated 2026-11-16, after P0 and P1 (branch `kerf/production-readiness`). The reasoning per item is in `docs/PRODUCTION-READINESS-AUDIT.md`; what's built and how it was checked is in `docs/PRODUCTION-IMPLEMENTATION-REPORT.md`.

**Status:** P0 and P1 are done. **P2 (accounts, plans, billing, AI allowance, founder admin) waits on two decisions from Tobi** (below). P3 (website) can start in parallel.

## Founder actions (only Tobi can do these)

| Action | Needed for | When |
|---|---|---|
| Decide whether `kerf/production-readiness` becomes a pull request and gets merged into `main` | Everything | Now |
| After merging: restart your running Tovi (start page on :4100). Until then it still uses the old code, which other computers on your Wi-Fi can reach | Safety in daily use | After merge |
| OK one test pull request on `squarepegng/northfold-demo`, to re-check a real GitHub hand off (and the sign-in → repository list flow with your real account) | Confidence before beta | Any time |
| Apple Developer account ($99/yr) so Tovi.app can be signed and notarised (otherwise testers right-click → Open, and some company Macs block it) | Beta testers | Before beta |
| An app icon for Tovi.app (today it uses the default icon) | Beta | Before beta |
| **Decision 1: hosted backend** (recommendation below) | P2 | Now |
| **Decision 2: payment provider** (comparison below). Tovi creates no accounts and accepts no terms for you | P2 billing | Now |
| Buy/confirm `usetovi.com` and the `hello@usetovi.com` mailbox | Website, invite emails | P3 |
| Review the privacy and terms drafts, ideally with a lawyer | Public website | P3 |
| Your OpenAI and Google keys in Settings, so 1.8 can be verified | Public launch | Before launch |

## P1 leftovers (small, not blocking a private beta)

| Task | Why it's left | Notes |
|---|---|---|
| A per-launch secret between Tovi.app and its local servers | Only matters once the Mac app is the main way in | The guard already blocks websites and the network |
| Keys in the macOS Keychain instead of `~/Kerf/.env` | Same | `.env` is owner-only (mode 600) and outside the app |
| Icon previews from unpkg → served by Tovi | Images only, no scripts | Low risk |
| A real team's Next.js, Tailwind v4 and TypeScript project | Needs a real project (with permission) | Samples all pass |
| Clean-Mac install test of Tovi.app (Gatekeeper, the download path) | Needs a clean macOS user or Mac | The bundled engine ran with a stripped PATH |
| "Apply only what Tovi proposed" on the server | Low value now that other websites are blocked | Revisit with cloud mode |

## Decision 1: hosted backend (for accounts, plans, billing, Tovi-managed AI, admin)

Tovi has no server today. Paid plans need one for: sign-in, plans and allowances, payment webhooks, a proxy that holds Tovi's own AI key and meters each user, problem reports, and your admin view.

**Recommendation: Supabase**, with GitHub as the only sign-in.
- One dashboard for users, data and logs, which suits a designer-founder.
- Postgres with per-user access rules; GitHub sign-in is built in (testers already have GitHub).
- Edge Functions for payment webhooks and the AI proxy (Tovi's key never leaves the server; each request is metered against the plan's allowance before it's sent).
- Free tier is enough for the beta; the paid tier ($25/month) when it matters.

**Alternative:** Cloudflare Workers + D1 (cheaper at scale, a fast AI proxy at the edge, but more pieces to wire and no built-in user dashboard).

Desktop sign-in would use GitHub's device code (the same flow Tovi already uses for gh), so nobody pastes tokens.

## Decision 2: payment provider (checked 2026-11-16, confirm with each provider before signing up)

| | Paddle | Lemon Squeezy | Stripe (via Atlas US company) | Paystack |
|---|---|---|---|---|
| Who handles sales tax/VAT worldwide | **Paddle** (merchant of record) | **Lemon Squeezy** (merchant of record) | **You** (Stripe Tax helps, but you file) | You |
| Pays out to Nigeria | Listed by third-party trackers (2026); not confirmed on Paddle's own page | Bank payouts listed for Nigeria in their docs; USD | US company and US bank account needed | Yes (NGN; USD to a Zenith domiciliary account) |
| Fees | ~5% + 50¢ | 5% + 50¢, plus about 1.5% international and 0.5% on subscriptions (third-party figures) | ~2.9% + 30¢ plus international and Billing fees; Atlas $500 once, then about $400/yr agent + Delaware tax | ~3.9% on USD cards (help-centre figure, undated) |
| Subscriptions, upgrades, failed-payment retries | Yes | Yes | Yes (best tooling) | Yes (Plans + Subscriptions) |
| Fit for Tovi | **Best first choice**: software-only, global tax handled | **Good fallback**: simpler, smaller | Best later, when volume justifies running your own tax | Only for Nigerian customers paying in naira |

**Recommendation:** apply to **Paddle** first, with **Lemon Squeezy** as the fallback if Paddle's review is slow or says no. Move to Stripe through a US company only when revenue makes the lower fees worth handling tax yourself. Tovi's billing code will talk to one small "billing" module, so the provider can be switched later without touching the rest.

Sources: [Paddle country trackers (AgentaOS)](https://agentaos.ai/answers/which-merchant-of-record-pays-out-to-my-country), [supportedcountries.com/paddle](https://supportedcountries.com/paddle/), [Lemon Squeezy supported countries](https://docs.lemonsqueezy.com/help/getting-started/supported-countries), [Lemon Squeezy pricing](https://www.lemonsqueezy.com/pricing), [Lemon Squeezy fees (AgentaOS)](https://agentaos.ai/answers/lemon-squeezy-fees), [Stripe Atlas review (Rho)](https://www.rho.co/blog/stripe-atlas-review), [Delaware costs (Stripe)](https://stripe.com/en-de/resources/more/delaware-incorporation-costs-and-fees-what-corporations-and-llcs-need-to-know), [Paystack international payments](https://support.paystack.com/hc/en-us/articles/360009973799-Can-I-accept-payments-in-US-Dollars-USD-).

## P2 (after the decisions)

Accounts (GitHub sign-in, sessions, sign-out); plans Free / Pro / Team with entitlements checked in Tovi; checkout, verification webhooks, renewals, failed payments, cancel, upgrade/downgrade, billing history; Tovi-managed AI through the proxy with monthly allowances and enforcement; per-user usage and cost (the local log in `~/Kerf/usage.jsonl` already has the shape); problem reports sent to the backend (opt-in); founder admin (users, active and paying users, subscriptions, AI spend, revenue, failed payments, errors).

## P3

Website as its own Vercel project (root `website/`), domain + HTTPS, the invite form's `data-endpoint` connected (a Supabase table if Decision 1 is Supabase), cookie-free analytics, privacy and terms pages, Open Graph/Twitter metadata, favicon, `robots.txt`, `sitemap.xml`, phone/tablet/desktop and browser checks, download instructions for Tovi.app.

## P4 (later)

Figma match (2.1), states (2.3), visual regression, "used in N places", design-system audit, richer hand-off summaries.

## Verdict

- **Now:** ready for a **private beta with a handful of hand-picked testers**, once the branch is merged, Tovi.app is signed (or testers accept right-click → Open) and one real hand off has been re-checked on northfold-demo.
- **Paid beta:** after P2 (backend, billing, Tovi-managed AI).
- **Public launch:** after P2, P3, verified OpenAI + Gemini (1.8), and a few real teams' projects on Next.js / Tailwind v4.
