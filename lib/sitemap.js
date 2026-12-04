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

// Customer /p/ pages never appear in the sitemap at all -- they're noindex
// (see server.js's GET /p/:param), and listing a noindex URL in a sitemap
// is itself a bad signal to crawlers (Google's own sitemap docs say so).
// This only ever lists LaunchNestAI's own public pages: the homepage today,
// plus whatever static pages (examples, guides, FAQ, pricing) get added
// later -- each just a fixed { path, lastmod } entry, not anything read
// from the landing_pages table.
export function buildSitemapXml({ siteUrl, pages }) {
  const urlEntries = pages.map(page => `  <url>\n    <loc>${escapeXml(`${siteUrl}${page.path}`)}</loc>\n${page.lastmod ? `    <lastmod>${escapeXml(page.lastmod)}</lastmod>\n` : ''}  </url>`);

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlEntries.join('\n')}\n</urlset>\n`;
}
