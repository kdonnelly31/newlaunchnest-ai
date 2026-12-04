-- Defense in depth underneath the app-level check in server.js's
-- DELETE /api/landing-pages/:id -- that check is what gives a seller a
-- friendly error message, but this trigger is what guarantees the one row
-- flagged is_homepage (see GET / and docs/seo-indexing-plan.md) can never
-- actually be deleted, no matter what code path tries it: the app route,
-- a future code path that forgets this check, or a one-off SQL fix run by
-- hand. Without this, deleting that row takes the live homepage down
-- (confirmed in production on 2026-12-03 -- the row was deleted through
-- the normal delete-a-page flow, which had no idea it was the homepage).
create or replace function public.prevent_homepage_deletion()
returns trigger as $$
begin
  if old.is_homepage then
    raise exception 'Cannot delete this landing page: it is currently flagged as the site homepage (is_homepage = true). Flag a different page as the homepage first.';
  end if;
  return old;
end;
$$ language plpgsql;

create trigger prevent_homepage_deletion
  before delete on public.landing_pages
  for each row
  execute function public.prevent_homepage_deletion();
