# LaunchNestAI — Project Context

Condensed from Kim's "LaunchNest AI — Business Profile & Dream Client" doc
(2026-11-08). Full version lives in Claude's memory for this project; this is
the short, dev-facing version.

## Product
LaunchNestAI turns a seller's existing Etsy listing (photos + details) into
AI-generated marketing assets — a focused landing page today, Pinterest pins
planned — sold as a finished digital good on Etsy, not as software access,
to stay within Etsy's rules against selling subscriptions to apps. It is a
marketing tool: it never replaces Etsy checkout and never guarantees sales.
Every destination link / CTA goes back to the seller's own Etsy listing —
checkout always stays on Etsy.

Dream client is "Busy Bree" — an existing Etsy seller with good products but
almost no time or design/coding skill, wary of subscriptions and "techy"
tools. Full profile in the section below.

**Current offer:** $15 for 3 landing pages. Buying the Etsy listing again on
Etsy adds 3 more pages to the account automatically — no new order number
needed.

**Customer flow (8 steps):**
1. Start — click "Create My Landing Page," enter email, send verification code.
2. Check email — copy the code, enter it, click "Verify Code."
3. Verify purchase — first-time customers enter their Etsy order number.
4. Find shop — Etsy shop name is pre-filled, click "Search."
5. Choose product — pick the Etsy listing to feature on the page.
6. Create page — LaunchNestAI builds a focused, one-message landing page.
7. View & share — saved under "My Landing Pages"; copy link, share anywhere.
8. Create more — repurchasing on Etsy adds 3 more pages automatically.

**Pricing note:** Pinterest pin pricing is not decided yet. Don't hardcode
or assume a price or page-count for pins anywhere in code.

**Dev priority right now:** favor small fixes over new features. Kim is
working toward her first sales — stability and polish on what already
exists beats growing scope until that happens.

For SEO/indexing work, follow docs/seo-indexing-plan.md.

## Dream client — "Busy Bree"
An existing Etsy seller with good products, almost no time (5-10 hrs/week
total) or design/coding skill, wary of subscriptions and "techy" tools. Wants
a done-for-her way to look professional and promote listings beyond Etsy
search, in minutes. Her top objections, and the answers that work: "will
this get me sales?" → be honest, it improves presentation/sharing, doesn't
guarantee sales; "will I get stuck?" → make it dead simple, no learning
curve; "another monthly fee?" → one-time purchase, no login to manage;
"is my listing safe?" → always links back to her own Etsy listing, checkout
stays on Etsy.

## Brand voice for any AI-generated or customer-facing copy
Helpful, encouraging, professional but approachable, simple, practical,
outcomes-focused (not technology-focused).

- **Don't**: technical jargon (API, prompt, deploy) in customer-facing text;
  promise sales/traffic/rankings; invent testimonials/numbers/case studies;
  hype, fake urgency, or pushy CTAs.
- **Words to use**: simple, done for you, minutes, professional, share,
  confidence, your products.
- **Words to avoid**: guaranteed sales, viral, passive income, "AI-powered"
  as a lead, technical terms.

Apply these as guardrails in any Claude prompt that writes customer-facing
text (see `lib/pageStoryGenerator.js` for the existing pattern).

## Approval gate
Nothing publishes without explicit approval (Kim's, or for seller-facing
flows, the seller's own). No feature should auto-publish or auto-post on a
seller's behalf without an explicit confirm step.

## Guiding question before building anything new
"Will this make marketing easier, faster, or more effective for a busy
seller who lacks design or coding skills?" If the answer is unclear,
validate it before investing real time.

## How to work with Kim on this project
Act as a strategic partner, not just an order-taker — **challenge weak ideas
instead of agreeing by default.** For business/product/marketing decisions,
prefer this structure: recommendation → customer problem/opportunity →
evidence vs. assumptions → recommended solution → prioritized steps → risks
→ next action. Don't present many competing directions — help decide where
to spend time. For routine dev tasks, plain step-by-step instructions are
enough.
