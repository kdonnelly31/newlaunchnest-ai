import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSlug, generateShortId, buildSlugId, parseShortIdFromParam, isLegacyUuid } from './slug.js';

// --- buildSlug ---

test('buildSlug: lowercases and hyphenates a normal title', () => {
  assert.equal(buildSlug('A Mug Worth Waking Up For'), 'a-mug-worth-waking-up-for');
});

test('buildSlug: strips the whole word "Etsy" (any case), not just the letters', () => {
  assert.equal(buildSlug('Etsy Landing Pages for Sellers'), 'landing-pages-for-sellers');
  assert.equal(buildSlug('My ETSY Shop Banner'), 'my-shop-banner');
});

test('buildSlug: never mangles a word that merely contains "etsy" as a substring', () => {
  assert.equal(buildSlug('Etsymania Sticker Pack'), 'etsymania-sticker-pack');
});

test('buildSlug: collapses punctuation and repeated separators into single hyphens', () => {
  assert.equal(buildSlug('3 Professional Pages, Shareable  Social Media!'), '3-professional-pages-shareable-social-media');
});

test('buildSlug: returns an empty string for a title that is only the word "Etsy"', () => {
  assert.equal(buildSlug('Etsy Etsy'), '');
});

test('buildSlug: returns an empty string for a missing/empty title', () => {
  assert.equal(buildSlug(''), '');
  assert.equal(buildSlug(null), '');
});

test('buildSlug: truncates a long title at a word boundary instead of cutting mid-word', () => {
  const title = 'Etsy Landing Pages for Sellers, Promotional Items, Digital Marketing, 3 Professional Product Pages, Shareable Social Media';
  const slug = buildSlug(title);
  assert.ok(slug.length <= 60, `expected <= 60 chars, got ${slug.length}`);
  assert.doesNotMatch(slug, /-$/);
  assert.ok('landing-pages-for-sellers-promotional-items-digital-marketing-3-professional-product-pages-shareable-social-media'.startsWith(slug));
});

test('buildSlug: falls back to a mid-word slice when the slug has no early hyphen to cut at', () => {
  const slug = buildSlug('Supercalifragilisticexpialidocioussupercalifragilisticexpialidocious Mug');
  assert.equal(slug.length, 60);
});

// --- generateShortId ---

test('generateShortId: produces an 8-character lowercase base36 code', () => {
  const id = generateShortId();
  assert.match(id, /^[0-9a-z]{8}$/);
});

test('generateShortId: produces different codes across calls', () => {
  const ids = new Set(Array.from({ length: 50 }, () => generateShortId()));
  assert.ok(ids.size > 1, 'expected at least some variation across 50 generated ids');
});

// --- buildSlugId ---

test('buildSlugId: joins slug and short id with a hyphen', () => {
  assert.equal(buildSlugId('a-mug-worth-waking-up-for', 'abc123xy'), 'a-mug-worth-waking-up-for-abc123xy');
});

test('buildSlugId: falls back to the bare short id when the slug is empty', () => {
  assert.equal(buildSlugId('', 'abc123xy'), 'abc123xy');
});

// --- parseShortIdFromParam ---

test('parseShortIdFromParam: extracts the short id from a full slug-id URL segment', () => {
  assert.equal(parseShortIdFromParam('a-mug-worth-waking-up-for-abc123xy'), 'abc123xy');
});

test('parseShortIdFromParam: accepts a bare short id with no slug', () => {
  assert.equal(parseShortIdFromParam('abc123xy'), 'abc123xy');
});

test('parseShortIdFromParam: still resolves the short id even behind a stale/wrong slug', () => {
  assert.equal(parseShortIdFromParam('totally-different-old-title-abc123xy'), 'abc123xy');
});

test('parseShortIdFromParam: returns null for a param that is not shaped like one of our URLs', () => {
  assert.equal(parseShortIdFromParam('not-a-valid-id'), null);
  assert.equal(parseShortIdFromParam('too-short-abc1'), null);
});

test('parseShortIdFromParam: returns null for a legacy full uuid (handled separately via isLegacyUuid)', () => {
  assert.equal(parseShortIdFromParam('7ccb4de5-9f5f-48e8-b783-4262945afd71'), null);
});

// --- isLegacyUuid ---

test('isLegacyUuid: recognizes a full uuid regardless of case', () => {
  assert.equal(isLegacyUuid('7ccb4de5-9f5f-48e8-b783-4262945afd71'), true);
  assert.equal(isLegacyUuid('7CCB4DE5-9F5F-48E8-B783-4262945AFD71'), true);
});

test('isLegacyUuid: rejects a slug-id url and other non-uuid strings', () => {
  assert.equal(isLegacyUuid('a-mug-worth-waking-up-for-abc123xy'), false);
  assert.equal(isLegacyUuid('abc123xy'), false);
});
