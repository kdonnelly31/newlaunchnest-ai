// Pure XML-building logic, kept separate from server.js's Supabase query so
// it's testable without a database -- mirrors the lib/listingFacts.js split
// (fact extraction vs. rendering) already used throughout this codebase.

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildPageUrl(siteUrl, id) {
  return `${siteUrl}/p/${id}`;
}

// A row is excluded if it's been turned off by hand (indexable: false), OR
// if its canonical_url points somewhere other than itself -- that second
// case means it's a known duplicate, and listing a non-canonical URL in a
// sitemap is itself a bad signal to crawlers (Google's own sitemap docs say
// so), so a duplicate never needs its `indexable` flag turned off
// separately just to keep it out of the sitemap.
export function isPageSitemapEligible(row, siteUrl) {
  if (!row.indexable) return false;
  if (row.canonical_url && row.canonical_url !== buildPageUrl(siteUrl, row.id)) return false;
  return true;
}

export function buildSitemapXml({ siteUrl, homepageUpdatedAt, pages }) {
  const urlEntries = [
    `  <url>\n    <loc>${escapeXml(`${siteUrl}/`)}</loc>\n${homepageUpdatedAt ? `    <lastmod>${escapeXml(homepageUpdatedAt)}</lastmod>\n` : ''}  </url>`,
    ...pages
      .filter(page => isPageSitemapEligible(page, siteUrl))
      .map(page => `  <url>\n    <loc>${escapeXml(buildPageUrl(siteUrl, page.id))}</loc>\n    <lastmod>${escapeXml(page.updated_at)}</lastmod>\n  </url>`),
  ];

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlEntries.join('\n')}\n</urlset>\n`;
}
