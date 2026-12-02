-- Adds what /sitemap.xml and the indexing-control feature need, none of which
-- existed on landing_pages before now:
--   updated_at    -- sitemap <lastmod>; also what the IndexNow trigger checks
--                    to know a page's content actually changed, not just that
--                    someone viewed it (views never write the row).
--   indexable     -- the sitemap's inclusion gate. There's no draft/publish
--                    concept in this app (every page is live the moment
--                    it's created, see POST /api/landing-pages) -- this is
--                    the one toggle that exists, default true so existing
--                    pages behave exactly as before.
--   canonical_url -- set on a duplicate page to point search engines at the
--                    page that should actually rank. The sitemap route
--                    excludes any row where this is set and differs from the
--                    row's own URL -- listing a non-canonical URL in a
--                    sitemap is itself a bad signal to crawlers, so that's
--                    enforced in one place rather than requiring indexable
--                    to also be turned off by hand for the same duplicate.
alter table public.landing_pages
  add column updated_at timestamptz not null default now(),
  add column indexable boolean not null default true,
  add column canonical_url text;

-- ALTER TABLE's default backfills every existing row's updated_at to the
-- moment this migration runs, not when each page was actually last
-- touched -- without this, every pre-existing page's sitemap <lastmod>
-- would read as "today" regardless of its real age. created_at is the best
-- available substitute for "last touched" on a row with no edit history yet.
update public.landing_pages set updated_at = created_at;

-- Reuses the trigger function profiles already defined (20260904000000) --
-- "set new.updated_at = now() on every update" is identical logic, no need
-- for a second copy of the same function body.
create trigger set_updated_at
  before update on public.landing_pages
  for each row
  execute function public.handle_updated_at();
