-- Run only after every existing row has been backfilled with a short_id and
-- slug (see the migration just before this one) -- these constraints would
-- fail on any row still null, or any accidental short_id collision.
alter table public.landing_pages
  alter column short_id set not null,
  alter column slug set not null,
  add constraint landing_pages_short_id_key unique (short_id);

create index if not exists landing_pages_short_id_idx on public.landing_pages (short_id);
