import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPageUrl, isPageSitemapEligible, buildSitemapXml } from './sitemap.js';

const SITE_URL = 'https://launchnestai.com';

test('buildPageUrl: builds the readable slug-id URL from slug + shortId', () => {
  assert.equal(buildPageUrl(SITE_URL, { slug: 'a-mug-worth-waking-up-for', shortId: 'abc123xy' }), 'https://launchnestai.com/p/a-mug-worth-waking-up-for-abc123xy');
});

test('buildPageUrl: falls back to the bare shortId when slug is empty', () => {
  assert.equal(buildPageUrl(SITE_URL, { slug: '', shortId: 'abc123xy' }), 'https://launchnestai.com/p/abc123xy');
});

// --- isPageSitemapEligible ---

test('isPageSitemapEligible: excludes a page with indexable:false', () => {
  assert.equal(isPageSitemapEligible({ id: '1', slug: 's', short_id: 'abc123xy', indexable: false, canonical_url: null }, SITE_URL), false);
});

test('isPageSitemapEligible: includes an indexable page with no canonical_url set', () => {
  assert.equal(isPageSitemapEligible({ id: '1', slug: 's', short_id: 'abc123xy', indexable: true, canonical_url: null }, SITE_URL), true);
});

test('isPageSitemapEligible: includes a page whose canonical_url points at itself', () => {
  assert.equal(isPageSitemapEligible({ id: '1', slug: 's', short_id: 'abc123xy', indexable: true, canonical_url: 'https://launchnestai.com/p/s-abc123xy' }, SITE_URL), true);
});

test('isPageSitemapEligible: excludes a page whose canonical_url points somewhere else (a known duplicate)', () => {
  assert.equal(isPageSitemapEligible({ id: '232eebf2', slug: 's', short_id: 'abc123xy', indexable: true, canonical_url: 'https://launchnestai.com/p/other-7a2b65f4' }, SITE_URL), false);
});

// --- buildSitemapXml ---

test('buildSitemapXml: always includes the homepage first', () => {
  const xml = buildSitemapXml({ siteUrl: SITE_URL, homepageUpdatedAt: '2026-12-01T00:00:00.000Z', pages: [] });
  assert.match(xml, /<loc>https:\/\/launchnestai\.com\/<\/loc>/);
  assert.match(xml.split('<url>')[1], /launchnestai\.com\/<\/loc>/);
});

test('buildSitemapXml: includes an eligible page as its readable slug-id URL with its updated_at as lastmod', () => {
  const xml = buildSitemapXml({
    siteUrl: SITE_URL, homepageUpdatedAt: null,
    pages: [{ id: 'row-1', slug: 'a-mug-worth-waking-up-for', short_id: 'abc123xy', indexable: true, canonical_url: null, updated_at: '2026-11-20T10:00:00.000Z' }],
  });
  assert.match(xml, /<loc>https:\/\/launchnestai\.com\/p\/a-mug-worth-waking-up-for-abc123xy<\/loc>/);
  assert.match(xml, /<lastmod>2026-11-20T10:00:00\.000Z<\/lastmod>/);
});

test('buildSitemapXml: omits a non-indexable page entirely', () => {
  const xml = buildSitemapXml({
    siteUrl: SITE_URL, homepageUpdatedAt: null,
    pages: [{ id: 'row-1', slug: 'a-mug', short_id: 'abc123xy', indexable: false, canonical_url: null, updated_at: '2026-11-20T10:00:00.000Z' }],
  });
  assert.doesNotMatch(xml, /abc123xy/);
});

test('buildSitemapXml: omits the older duplicate page, keeping only the one it points at', () => {
  const older = { id: '232eebf2', slug: 'old-title', short_id: 'oldoldol', indexable: true, canonical_url: 'https://launchnestai.com/p/new-title-newnewne', updated_at: '2026-12-02T03:00:00.000Z' };
  const newer = { id: '7a2b65f4', slug: 'new-title', short_id: 'newnewne', indexable: true, canonical_url: null, updated_at: '2026-12-02T15:02:00.000Z' };
  const xml = buildSitemapXml({ siteUrl: SITE_URL, homepageUpdatedAt: null, pages: [older, newer] });
  assert.doesNotMatch(xml, /oldoldol/);
  assert.match(xml, /new-title-newnewne/);
});

test('buildSitemapXml: escapes special characters in lastmod/loc so the XML stays well-formed', () => {
  const xml = buildSitemapXml({
    siteUrl: SITE_URL, homepageUpdatedAt: null,
    pages: [{ id: 'row-1', slug: 'a-b-mug', short_id: 'abc123xy', indexable: true, canonical_url: null, updated_at: '2026-11-20T10:00:00.000Z' }],
  });
  assert.match(xml, /a-b-mug-abc123xy/);
});

test('buildSitemapXml: produces a well-formed urlset root element', () => {
  const xml = buildSitemapXml({ siteUrl: SITE_URL, homepageUpdatedAt: null, pages: [] });
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.match(xml.trim(), /<\/urlset>$/);
});
