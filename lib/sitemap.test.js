import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPageUrl, buildSitemapXml } from './sitemap.js';

const SITE_URL = 'https://launchnestai.com';

test('buildPageUrl: builds the readable slug-id URL from slug + shortId', () => {
  assert.equal(buildPageUrl(SITE_URL, { slug: 'a-mug-worth-waking-up-for', shortId: 'abc123xy' }), 'https://launchnestai.com/p/a-mug-worth-waking-up-for-abc123xy');
});

test('buildPageUrl: falls back to the bare shortId when slug is empty', () => {
  assert.equal(buildPageUrl(SITE_URL, { slug: '', shortId: 'abc123xy' }), 'https://launchnestai.com/p/abc123xy');
});

// --- buildSitemapXml ---
// Customer /p/ pages never appear here at all -- only LaunchNestAI's own
// fixed list of public pages (homepage today, more later).

test('buildSitemapXml: includes the homepage with its lastmod', () => {
  const xml = buildSitemapXml({ siteUrl: SITE_URL, pages: [{ path: '/', lastmod: '2026-12-01T00:00:00.000Z' }] });
  assert.match(xml, /<loc>https:\/\/launchnestai\.com\/<\/loc>/);
  assert.match(xml, /<lastmod>2026-12-01T00:00:00\.000Z<\/lastmod>/);
});

test('buildSitemapXml: omits lastmod entirely when a page has none', () => {
  const xml = buildSitemapXml({ siteUrl: SITE_URL, pages: [{ path: '/', lastmod: null }] });
  assert.doesNotMatch(xml, /<lastmod>/);
});

test('buildSitemapXml: lists multiple static pages, each at siteUrl + path', () => {
  const xml = buildSitemapXml({
    siteUrl: SITE_URL,
    pages: [
      { path: '/', lastmod: '2026-12-01T00:00:00.000Z' },
      { path: '/pricing', lastmod: '2026-11-20T10:00:00.000Z' },
    ],
  });
  assert.match(xml, /<loc>https:\/\/launchnestai\.com\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/launchnestai\.com\/pricing<\/loc>/);
});

test('buildSitemapXml: escapes special characters in loc/lastmod so the XML stays well-formed', () => {
  const xml = buildSitemapXml({ siteUrl: SITE_URL, pages: [{ path: '/a&b', lastmod: '2026-11-20T10:00:00.000Z' }] });
  assert.match(xml, /a&amp;b/);
  assert.doesNotMatch(xml, /\/a&b/);
});

test('buildSitemapXml: produces a well-formed urlset root element', () => {
  const xml = buildSitemapXml({ siteUrl: SITE_URL, pages: [] });
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.match(xml.trim(), /<\/urlset>$/);
});
