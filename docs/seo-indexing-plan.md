# SEO & Indexing Plan — launchnestai.com landing pages

Last updated: 2026-12-04 (homepage became the primary product page)

Goal: every real, published landing page (`/p/...`) is discoverable and
indexable by Google and Bing, and readable by AI assistants (ChatGPT,
Gemini, Perplexity, Claude), which rely on those indexes and their own
crawlers.

## Rules for Claude Code working on this

- Show a plan before changing code. Don't commit or deploy without asking.
- Landing page text, prices, sale date and Q&A must be in the
  server-rendered HTML. AI crawlers don't run JavaScript.
- After any change, give curl commands to verify it on production.

## Status

### Done and verified on production

- `robots.txt` is live (allows all crawlers, points to the sitemap).
- `sitemap.xml` is live: https://launchnestai.com/sitemap.xml
  Currently 7 URLs (homepage + 6 landing pages). No UUID URLs, no
  non-primary duplicates, no "etsy" in any path.
- Google Search Console: Domain property `launchnestai.com` verified by
  DNS TXT record at GoDaddy (nameservers ns55/ns56.domaincontrol.com).
  Never remove that TXT record. DNS is managed at GoDaddy, not Vercel.
- Readable URLs: `/p/{name-slug}-{8-char generated code}`, e.g.
  `/p/landing-pages-for-sellers-promotional-items-digital-ov72nd52`. Old
  `/p/{full-uuid}` URLs redirect to the new URL.
- Duplicate rule: pages for the same Etsy listing → newest is primary
  (self-canonical, in sitemap); older ones canonical → primary, out of
  sitemap, still viewable.
- Sale end date fixed (shows December 31, 2026, matching Etsy) in the
  "Regularly / Price" line and the Q&A answer.
- "Instant digital download — available now." line and a Q&A entry for it.
- Etsy trademark disclaimer in every landing page footer.

### Main product page (current primary)

**https://launchnestai.com/** (the homepage itself).
Etsy listing: https://www.etsy.com/listing/4569723339/ai-landing-page-marketing-template-pdf

The homepage now renders this same listing's landing page content directly
at `/` -- canonical, `og:url`, and every JSON-LD `url` (including
Organization) all point at `https://launchnestai.com/`. This is a fixed
assignment (`landing_pages.is_homepage`): the duplicate rule's usual
"newest page wins" never applies to this listing -- any new page created
for it defers to the homepage, never the other way around.

`.../p/landing-pages-for-sellers-promotional-items-digital-ov72nd52`
(the previous primary) still renders and is still reachable, but is now a
non-primary duplicate of the homepage -- canonical → `/`, dropped from the
sitemap. (That page itself had replaced the old `/p/7a2b65f4-…` and
`/p/232eebf2-…` pages.)

The login/create-page tool moved to `/create.html` (disallowed in
`robots.txt`) so `/` could be real marketing content for crawlers and AI
assistants instead of a bare login box.

## Open items for Claude Code

- Sitemap audit. The sitemap went from ~70 URLs to 6 landing pages.
  Produce a table of every published page NOT in the sitemap: title, Etsy
  listing ID, created date, and reason excluded (test/noindex, or
  duplicate → which primary). Confirm the duplicate rule matches on Etsy
  listing ID, not shop or title. No real customer page for a distinct
  product should be excluded.
- `og:url` / JSON-LD `url` on non-primary pages must match the canonical
  (primary) URL. Currently `…-3gxx6m92` has canonical → `…-ov72nd52` but
  `og:url` → itself.
- Hero price badge must also show the sale end date (e.g. "Sale ends
  Dec 31"). It currently shows only "$20.00 / $15.00 USD".
- `lastmod` must change only when a page's content actually changes (not
  on migrations or bulk jobs). The 5 customer pages all share
  `2026-12-02T21:09:25` from the migration. That's acceptable once; don't
  repeat it.
- Confirm JSON-LD is present on landing pages (not verifiable from the
  outside yet). See "Required on every landing page".
- Readable-URL detail: the 8-char suffix is a generated, stable, unique
  code (not the first 8 chars of the UUID). Keep it stable forever; the
  page is looked up by this code, and a stale name part should 301 to the
  current URL.

## Decisions (follow these)

- One primary page per Etsy listing (matched by Etsy listing ID). The
  newest page is primary. Pages for different products are each their
  own primary (self-canonical).
- Only real pages are indexable. Drafts, tests and duplicates get
  `indexable = false`, `<meta name="robots" content="noindex">` (or a
  canonical to the primary for duplicates), and stay out of the sitemap.
- URL format `/p/{name-slug}-{code}`: lowercase, hyphens, ~50-char slug,
  no filler or emoji. Never include "etsy" (any case) in a slug. Etsy's
  trademark policy bans "Etsy" in domain names and discourages implying
  affiliation. "For Etsy sellers" in page copy is fine.
- Etsy disclaimer in every footer: "Etsy is a trademark of Etsy, Inc.
  This page is not created or endorsed by Etsy, Inc."
- Canonical domain is `launchnestai.com` (no www).

## Required on every landing page

- `<title>`, `<meta name="description">`, `<link rel="canonical">`, and
  `og:url` equal to the canonical.
- JSON-LD:
  - Product + Offer: name, image, description, price (the sale price
    during a sale), `priceCurrency: USD`, `availability: InStock`, url
    (Etsy listing), `priceValidUntil` (sale end date, if any).
  - FAQPage built from the Q&A block.
  - Organization for LaunchNestAI.
- Sale end date shown in all three price spots (hero badge, price line,
  Q&A), stored and displayed as a plain calendar date or in the seller's
  time zone (America/New_York for my shop). Hide all sale text once the
  date passes.
- For digital products: "Instant digital download — available now."
- No headings with hard-coded prices.
- Descriptive alt text on all images.

## IndexNow (Bing and others)

- Key stored as an environment variable and served at `/<key>.txt`.
- POST changed URLs to `https://api.indexnow.org/indexnow` on publish,
  update (including price or sale changes) and unpublish.
- Run in the background; log failures; never block publishing.

## Verify (curl)

```bash
# Old UUID URL → 301 to the readable URL
curl -s -o /dev/null -D - "https://launchnestai.com/p/d395922c-3b48-4a5e-b3b9-94a46a3651c3" | grep -i "^HTTP\|^location"

# Canonical + og:url on a non-primary page (both should be …-ov72nd52)
curl -s "https://launchnestai.com/p/landing-pages-for-sellers-promotional-items-digital-3gxx6m92" | grep -oE '<link rel="canonical"[^>]*>|<meta property="og:url"[^>]*>'

# Sale end date in raw HTML (expect 3 matches incl. the hero badge)
curl -s "https://launchnestai.com/p/landing-pages-for-sellers-promotional-items-digital-ov72nd52" | grep -o 'Sale ends[^<]*\|through December[^<]*'

# JSON-LD (look for Product, Offer, priceValidUntil, FAQPage)
curl -s "https://launchnestai.com/p/landing-pages-for-sellers-promotional-items-digital-ov72nd52" | grep -o '<script type="application/ld+json">.*</script>' | head -c 2000

# Sitemap URL count and contents
curl -s "https://launchnestai.com/sitemap.xml" | grep -c "<loc>"
curl -s "https://launchnestai.com/sitemap.xml"
```

## My tasks (browser, not code)

- Submit https://launchnestai.com/sitemap.xml in Google Search Console
  and Bing Webmaster Tools (full URL).
- Request indexing for the main product page (the `…-ov72nd52` URL) in
  Google URL Inspection and Bing URL Submission.
- Set up www.launchnestai.com (currently NXDOMAIN): add the domain in
  Vercel with a redirect to launchnestai.com, then a CNAME www →
  Vercel's target in GoDaddy.
- About a week after submitting: check Search Console's Pages report and
  Bing's URL Inspection.
- Later: a hub page linking all products; Pinterest pins to each landing
  page; a Product Hunt launch.
