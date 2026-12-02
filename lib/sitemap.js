// Pure XML-building logic, kept separate from server.js's Supabase query so
// it's testable without a database -- mirrors the lib/listingFacts.js split
// (fact extraction vs. rendering) already used throughout this codebase.
import { buildSlugId } from './slug.js';

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// Readable Phase 2 URL: /p/{slug}-{shortId}, falling back to the bare
// shortId when a title stripped down to nothing (see lib/slug.js's
// buildSlug). The slug is decorative only -- every lookup uses shortId.
export function buildPageUrl(siteUrl, { slug, shortId }) {
  return `${siteUrl}/p/${buildSlugId(slug, shortId)}`;
}

// A row is excluded if it's been turned off by hand (indexable: false), OR
// if its canonical_url points somewhere other than itself -- that second
// case means it's a known duplicate, and listing a non-canonical URL in a
// sitemap is itself a bad signal to crawlers (Google's own sitemap docs say
// so), so a duplicate never needs its `indexable` flag turned off
// separately just to keep it out of the sitemap.
export function isPageSitemapEligible(row, siteUrl) {
  if (!row.indexable) return false;
  const ownUrl = buildPageUrl(siteUrl, { slug: row.slug, shortId: row.short_id });
  if (row.canonical_url && row.canonical_url !== ownUrl) return false;
  return true;
}

export function buildSitemapXml({ siteUrl, homepageUpdatedAt, pages }) {
  const urlEntries = [
    `  <url>\n    <loc>${escapeXml(`${siteUrl}/`)}</loc>\n${homepageUpdatedAt ? `    <lastmod>${escapeXml(homepageUpdatedAt)}</lastmod>\n` : ''}  </url>`,
    ...pages
      .filter(page => isPageSitemapEligible(page, siteUrl))
      .map(page => `  <url>\n    <loc>${escapeXml(buildPageUrl(siteUrl, { slug: page.slug, shortId: page.short_id }))}</loc>\n    <lastmod>${escapeXml(page.updated_at)}</lastmod>\n  </url>`),
  ];

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlEntries.join('\n')}\n</urlset>\n`;
}
