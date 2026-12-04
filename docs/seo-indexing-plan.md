# SEO & Indexing Plan — launchnestai.com

Last updated: 2026-12-03 (customer /p/ pages switched to noindex)

Goal: the LaunchNestAI marketing site (the homepage, and any future pages
about LaunchNestAI itself) is fully discoverable and indexable by Google,
Bing, and AI assistants (ChatGPT, Perplexity, Copilot, Claude). Customer
landing pages under `/p/` are explicitly **not** indexed — see "Why
customer pages are noindex" below.

## Rules for Claude Code working on this

- Show a plan before changing code. Don't commit or deploy without asking.
- Page text, prices, sale date and Q&A must be in the server-rendered
  HTML. AI crawlers don't run JavaScript.
- After any change, give curl commands to verify it on production.

## Why customer pages are noindex

Every `/p/` page is a real, legitimate page for the seller who owns it —
but hundreds of them, auto-generated from near-identical inputs and
indexed under one domain, is exactly the kind of thin/doorway-content
pattern that risks dragging down the whole domain's standing with Google.
Decision: only LaunchNestAI's own marketing pages compete for search
visibility. Customer pages still render fully, still carry full Product/
Offer/FAQPage JSON-LD and real alt text (useful to an AI assistant that
fetches the page directly, or to the seller sharing the link), they're
just excluded from the index and the sitemap.

## Status: done and verified on production

**Homepage (the only indexable page)**
- `https://launchnestai.com/` renders LaunchNestAI's own listing content
  directly at the root — see "Main product page" below.
- `<title>`: "Turn Your Etsy Listing Into a Landing Page | LaunchNestAI"
  (the ` | LaunchNestAI` suffix is homepage-only — a customer page's title
  is about their product, not LaunchNestAI, and is never branded this way).
- Self-referencing canonical, `og:*` tags, and Twitter Card tags
  (`summary_large_image`) — Twitter Card tags are homepage-only.
- JSON-LD: Organization (`name`, `url`, `sameAs` → the LaunchNestAI Etsy
  shop, `logo` — logo is homepage-only, since a customer page's own shop
  icon is that seller's, not LaunchNestAI's), Product + Offer (real price/
  currency/availability, `offers.url` → the real Etsy listing), FAQPage
  built from the real Q&A section. No invented ratings or reviews.
- `robots.txt`'s `Disallow` rules now belong to their own `User-agent: *`
  group (previously orphaned, belonging to no group).
- `www.launchnestai.com` and `http://launchnestai.com` 301 to
  `https://launchnestai.com` — hardcoded to the real domain, so this
  never fires in local dev or a Vercel preview. www itself isn't set up
  as a domain yet (NXDOMAIN) — see "My tasks" below — so that half is
  inert until then, but ready.

**Customer pages (`/p/`)**
- Every `/p/` page always renders `<meta name="robots" content="noindex,
  follow">`, regardless of that row's stored `indexable` value or
  duplicate status. "follow" (not "nofollow") so a crawler that does fetch
  the page can still follow its Buy-on-Etsy link.
- `sitemap.xml` lists only LaunchNestAI's own fixed pages (the homepage
  today) — never a `/p/` URL, full stop, independent of indexable/
  canonical_url.
- Readable URLs: `/p/{name-slug}-{8-char generated code}` (the 8-char
  suffix is a generated, stable, unique code, not the first 8 chars of a
  UUID). Old `/p/{full-uuid}` URLs 301 to the current readable URL; a
  stale slug with a valid code also 301s to the canonical spelling.
- Duplicate rule: pages for the same Etsy listing → newest is primary
  (self-canonical); older ones canonical → primary. This no longer
  affects the sitemap (nothing from `/p/` is ever in it either way) — it
  exists so a crawler that follows a link to an older page anyway credits
  the primary instead of treating each as separate content.
- Descriptive alt text on every image (hero, story, lifestyle items,
  final-CTA image, shop icon, gallery) — enforced by a test that fails if
  any image on a rendered page has an empty `alt=""`.
- Sale end date shown in the price line and Q&A answer (not the hero
  badge's own wording choice — see git history), timezone-correct, hidden
  once the sale actually ends.
- "Instant digital download — available now." line + matching Q&A entry.
- Etsy trademark disclaimer in every page's footer.
- `Offer.url` in every page's Product JSON-LD is the real Etsy listing
  URL (`listing.url`), never this page's own canonical — schema.org's
  Offer.url is where the item can actually be bought, which is always
  Etsy, never launchnestai.com itself.

## Main product page (the homepage)

**https://launchnestai.com/**
Etsy listing: https://www.etsy.com/listing/4569723339/ai-landing-page-marketing-template-pdf

The homepage renders this listing's content directly at `/` — canonical,
`og:url`, and every JSON-LD `url` point at `https://launchnestai.com/`.
This is a fixed assignment (`landing_pages.is_homepage`, enforced unique
at the database level): the duplicate rule's "newest page wins" never
applies to this listing — any new page created for it defers to the
homepage, never the other way around.

This same row is also still reachable at its own `/p/...` URL (whichever
short_id is currently assigned) for old bookmarks/backlinks — that URL
renders fine but is both noindex (same as every `/p/` page) and canonical
→ `/`, so it carries no separate search presence of its own.

The login/create-page tool lives at `/create.html` (disallowed in
`robots.txt`) so `/` is free to be real marketing content.

## Decisions (follow these)

- **Only the homepage is indexable.** Every `/p/` page is `noindex,
  follow`, unconditionally, regardless of indexable/canonical_url/content
  quality. This is a deliberate reversal of the original "every real page
  should be indexable" stance — see "Why customer pages are noindex."
- One primary page per Etsy listing (matched by Etsy listing ID). The
  newest page is primary, except the homepage's listing, which is
  permanently primary. Pages for different products are each their own
  primary (self-canonical).
- URL format `/p/{name-slug}-{code}`: lowercase, hyphens, ~50-char slug,
  no filler or emoji. Never include "etsy" (any case) in a slug — Etsy's
  trademark policy bans "Etsy" in domain names and discourages implying
  affiliation. "For Etsy sellers" in page copy is fine.
- Etsy disclaimer in every footer: "Etsy is a trademark of Etsy, Inc.
  This page is not created or endorsed by Etsy, Inc."
- Canonical domain is `launchnestai.com` (no www).

## Required on every page (indexable or not)

- `<title>`, `<meta name="description">`, `<link rel="canonical">`, and
  `og:url` equal to the canonical.
- JSON-LD: Product + Offer (name, image, description, price, `USD`,
  `availability`, `offers.url` → the real Etsy listing, `priceValidUntil`
  when there's an active sale), FAQPage from the real Q&A, Organization
  (name/url/sameAs always; logo only on the homepage).
- Sale end date in the price line and Q&A (not the hero badge), timezone-
  correct, hidden once the sale passes.
- "Instant digital download — available now." for digital products.
- No headings with hard-coded prices.
- Descriptive alt text on every image — no empty `alt=""` anywhere.

## IndexNow (Bing and others)

- Key stored as an environment variable, served at `/<key>.txt`.
- POSTs on create/update/delete. The URL submitted is the homepage URL
  when the affected row is flagged `is_homepage`, otherwise that row's
  own `/p/...` URL — never the wrong one of the two.
- Run inline with a short timeout (no true background execution on
  Vercel's serverless functions); best-effort, logged, never blocks the
  request it's attached to.

## Verify (curl)

```bash
# robots.txt and sitemap.xml
curl -s "https://launchnestai.com/robots.txt"
curl -s "https://launchnestai.com/sitemap.xml"

# Homepage: title, canonical, OG, Twitter Card, JSON-LD
curl -s "https://launchnestai.com/" | grep -oE '<title>[^<]*</title>|<link rel="canonical"[^>]*>|<meta property="og:[^"]*"[^>]*>|<meta name="twitter:[^"]*"[^>]*>'
curl -s "https://launchnestai.com/" | grep -o '<script type="application/ld+json">[^<]*</script>'

# Any /p/ page must be noindex, follow -- replace with a real current URL
curl -s "https://launchnestai.com/p/<slug>-<code>" | grep -o '<meta name="robots"[^>]*>'

# No image on the homepage has an empty alt
curl -s "https://launchnestai.com/" | grep -o '<img[^>]*>' | grep -c 'alt=""' # expect 0

# Old UUID URL -> 301 to the current readable URL
curl -s -o /dev/null -D - "https://launchnestai.com/p/<old-uuid>" | grep -i "^HTTP\|^location"
```

## My tasks (browser, not code)

- Submit https://launchnestai.com/sitemap.xml in Google Search Console
  and Bing Webmaster Tools (full URL) — note it now has only 1 URL.
- Request indexing for the homepage in Google URL Inspection and Bing
  URL Submission.
- Set up www.launchnestai.com (currently NXDOMAIN): add the domain in
  Vercel with a redirect to launchnestai.com, then a CNAME www →
  Vercel's target in GoDaddy. The code-level 301 is already in place and
  will work the moment this exists.
- About a week after submitting: check Search Console's Pages report and
  Bing's URL Inspection — the ~70 previously-discovered `/p/` URLs should
  start dropping out of the index over the following weeks.
- Later: a hub page linking all products; Pinterest pins to each landing
  page; a Product Hunt launch.
