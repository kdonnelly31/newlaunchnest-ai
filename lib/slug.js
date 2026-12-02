// Pure slug/short-id logic for Phase 2's readable URLs (/p/{slug}-{shortId}),
// kept separate from server.js so it's testable without a database -- same
// split already used by lib/sitemap.js and lib/indexNow.js.
import crypto from 'crypto';

const MAX_SLUG_LENGTH = 60;
const SHORT_ID_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';
const SHORT_ID_LENGTH = 8;
const SHORT_ID_PATTERN = `[0-9a-z]{${SHORT_ID_LENGTH}}`;
const BARE_SHORT_ID_RE = new RegExp(`^${SHORT_ID_PATTERN}$`);
const TRAILING_SHORT_ID_RE = new RegExp(`-(${SHORT_ID_PATTERN})$`);
// A legacy /p/:id URL is always a full Postgres uuid -- distinct enough from
// the new {slug}-{shortId} shape (8 lowercase base36 chars) that there's no
// ambiguity between the two formats.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Many Etsy listing titles include "Etsy" itself (e.g. "Etsy Landing Pages
// for Sellers") -- stripped as a whole word only, so it never mangles an
// unrelated word that merely contains those letters (e.g. "Etsymania").
export function buildSlug(title) {
  if (!title) return '';
  let slug = title
    .toLowerCase()
    .replace(/\betsy\b/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (slug.length > MAX_SLUG_LENGTH) {
    const truncated = slug.slice(0, MAX_SLUG_LENGTH);
    const lastHyphen = truncated.lastIndexOf('-');
    // Prefer cutting at a word boundary over slicing mid-word, but only if
    // that doesn't throw away almost the entire slug (a title with one very
    // long first word would otherwise collapse to nothing).
    slug = lastHyphen > MAX_SLUG_LENGTH / 2 ? truncated.slice(0, lastHyphen) : truncated;
  }
  return slug.replace(/^-+|-+$/g, '');
}

// Not cryptographically uniform (256 % 36 != 0) -- fine here, since this
// only needs to look unguessable and be checked for DB uniqueness on
// insert, not resist an attacker.
export function generateShortId() {
  const bytes = crypto.randomBytes(SHORT_ID_LENGTH);
  let id = '';
  for (let i = 0; i < SHORT_ID_LENGTH; i++) {
    id += SHORT_ID_CHARS[bytes[i] % SHORT_ID_CHARS.length];
  }
  return id;
}

export function buildSlugId(slug, shortId) {
  return slug ? `${slug}-${shortId}` : shortId;
}

// Pulls the short id back out of a /p/:param path segment. Works whether
// the slug text in front of it is current, stale, or missing entirely --
// the short id is the only part that's ever actually used to look up the
// row; the slug is just along for SEO readability. Returns null when param
// isn't shaped like one of our URLs at all (e.g. a typo or unrelated path).
export function parseShortIdFromParam(param) {
  if (BARE_SHORT_ID_RE.test(param)) return param;
  const match = param.match(TRAILING_SHORT_ID_RE);
  return match ? match[1] : null;
}

export function isLegacyUuid(param) {
  return UUID_RE.test(param);
}
