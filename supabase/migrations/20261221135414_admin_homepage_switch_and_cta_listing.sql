-- cta_listing_id: an optional Etsy listing id a landing_pages row carries
-- alongside is_homepage (migration 20261204000000). Only meaningful on the
-- homepage row: when that row's own listing has gone inactive, server.js's
-- GET / sends every buy button to this listing instead of showing
-- "Currently Unavailable" -- but only once it's live-confirmed that THIS
-- listing is actually active too (see lib/listingFacts.js's
-- applyHomepageCtaOverride). Set via set_homepage below, called from
-- my-pages.html's admin-only "Switch Homepage" panel.
alter table public.landing_pages
  add column cta_listing_id bigint;

-- Lets an admin switch the homepage to a different landing_pages row (and
-- set/clear its cta_listing_id) in one atomic step, so there's never a
-- moment with zero or two rows flagged is_homepage. Called directly from
-- the browser (my-pages.html), as the admin's own session -- not from a
-- service-role server route -- so, unlike grant_additional_pages
-- (20260910000000), this does its own auth.uid()-based admin + ownership
-- checks instead of relying on an app-layer gate the caller could bypass by
-- hitting the RPC directly. security definer only to let it flip
-- is_homepage on a row that isn't the caller's existing homepage row (the
-- plain "Users can view/update their own landing pages" policies wouldn't
-- let one caller touch two rows' is_homepage atomically otherwise).
create function public.set_homepage(p_page_id uuid, p_cta_listing_id bigint default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from profiles where id = auth.uid() and role = 'admin'
  ) then
    raise exception 'Only an admin can change the homepage.';
  end if;

  if not exists (
    select 1 from landing_pages where id = p_page_id and user_id = auth.uid()
  ) then
    raise exception 'That page was not found among your own pages.';
  end if;

  update landing_pages
     set is_homepage = false
   where is_homepage and id <> p_page_id;

  update landing_pages
     set is_homepage = true,
         cta_listing_id = p_cta_listing_id
   where id = p_page_id;
end;
$$;

revoke execute on function public.set_homepage(uuid, bigint) from public, anon;
grant execute on function public.set_homepage(uuid, bigint) to authenticated, service_role;

-- Defense in depth underneath set_homepage, same reasoning as
-- prevent_homepage_deletion (20261204010000): set_homepage is the only
-- intended way to flip is_homepage/cta_listing_id, but a seller's own
-- "Users can update their own landing pages" policy would otherwise let
-- them set is_homepage=true on an ordinary PATCH to their own row. Admins
-- (and the service role, which has no auth.uid() at all -- e.g. the
-- backend's own createLandingPageForListing insert) pass through
-- untouched; everyone else is blocked from touching either field, whether
-- inserting or updating.
create function public.guard_homepage_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_is_admin boolean;
begin
  if auth.uid() is null then
    return new;
  end if;

  select role = 'admin' into caller_is_admin
  from profiles where id = auth.uid();

  if coalesce(caller_is_admin, false) then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if coalesce(new.is_homepage, false) or new.cta_listing_id is not null then
      raise exception 'Only an admin can set the homepage or its replacement listing.';
    end if;
  else
    if new.is_homepage is distinct from old.is_homepage
       or new.cta_listing_id is distinct from old.cta_listing_id then
      raise exception 'Only an admin can change the homepage or its replacement listing.';
    end if;
  end if;

  return new;
end;
$$;

create trigger guard_homepage_fields
  before insert or update on public.landing_pages
  for each row
  execute function public.guard_homepage_fields();
