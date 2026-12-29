-- is_example: an admin-only flag Kim can set on any one of her own landing
-- pages to use it as a public sample of what LaunchNestAI makes, even
-- though the Etsy listing behind it is retired/inactive. When true, server.js's
-- GET /p/:param skips the live Etsy availability check entirely (so a later
-- refresh can never bring back "Currently Unavailable") and
-- lib/examplePage.js strips every purchase-related section/FAQ entry,
-- swapping every buy button to point at Kim's own "make a page like this"
-- listing instead. Defaults false; unlike is_homepage there's no "only one"
-- constraint -- any number of pages could in principle be flagged.
alter table public.landing_pages
  add column is_example boolean not null default false;

-- Defense in depth underneath the admin-only PATCH /api/admin/landing-pages/:id/example
-- route, same reasoning and shape as guard_homepage_fields (20261221135414):
-- that route already checks requireAdmin, but a customer's own "Users can
-- update their own landing pages" policy would otherwise let them flip
-- is_example=true on their own row via a direct Supabase call, bypassing
-- the app entirely. Admins (and the service role, which has no auth.uid()
-- at all -- e.g. the backend's own createLandingPageForListing insert)
-- pass through untouched; everyone else is blocked from setting it true,
-- whether inserting or updating.
create function public.guard_is_example_field()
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
    if coalesce(new.is_example, false) then
      raise exception 'Only an admin can mark a page as an example page.';
    end if;
  else
    if new.is_example is distinct from old.is_example then
      raise exception 'Only an admin can change whether a page is an example page.';
    end if;
  end if;

  return new;
end;
$$;

create trigger guard_is_example_field
  before insert or update on public.landing_pages
  for each row
  execute function public.guard_is_example_field();
