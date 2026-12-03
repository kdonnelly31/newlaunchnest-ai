-- Marks the one landing_pages row (across the whole table, any user) that
-- also serves as the site's homepage at '/' -- see server.js's GET / and
-- docs/seo-indexing-plan.md. The partial unique index enforces "at most
-- one" at the database level rather than relying on app code to never
-- flag a second row by mistake.
alter table public.landing_pages
  add column is_homepage boolean not null default false;

create unique index landing_pages_is_homepage_key
  on public.landing_pages (is_homepage)
  where is_homepage;
