-- Phase 2: readable /p/{slug}-{shortId} URLs, replacing the bare database id
-- in every public link. Both columns are nullable here because the only way
-- to backfill them for existing rows is lib/slug.js's own buildSlug/
-- generateShortId (word-boundary-aware "etsy" stripping, truncation, and
-- collision-checked random ids aren't worth re-deriving in SQL) -- that
-- backfill runs as a separate one-off script/query right after this
-- migration, then a follow-up migration adds the real NOT NULL + UNIQUE
-- constraints once every row actually has a value.
--   short_id -- the real lookup key for GET /p/:param. Fixed-length (8
--               lowercase base36 chars) and, once constrained, unique --
--               this is what a URL is actually looked up by; the slug in
--               front of it is cosmetic only.
--   slug     -- the readable text in the URL, derived from the listing
--               title. Not unique by design: two different listings can
--               produce the same slug text, since short_id is what
--               disambiguates them.
alter table public.landing_pages
  add column short_id text,
  add column slug text;
