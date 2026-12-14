-- =====================================================================
-- Security fix: stop students from making themselves staff.
--
-- The "update own profile" policy in schema.sql lets people change any
-- column of their own row, and that includes role and is_suspended. Anyone
-- signed in could set role = 'admin' from the browser console, and then read
-- answer keys or start a live class.
--
-- Paste into Supabase → SQL Editor → New query → Run. Safe to run again.
-- Students can still change their name, photo and leaderboard setting.
-- Staff, and SQL you run yourself in the SQL Editor, are not affected.
-- =====================================================================

create or replace function guard_profile_role() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not is_staff()
     and (new.role is distinct from old.role
          or new.is_suspended is distinct from old.is_suspended) then
    raise exception 'You cannot change this.';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_profile_role on profiles;
create trigger guard_profile_role before update on profiles
  for each row execute function guard_profile_role();

-- Check this list: everyone here can use the admin pages.
-- If there is a name you do not know, change it back with:
--   update profiles set role = 'student' where id = 'THE-ID-SHOWN';
select id, full_name, role, created_at from profiles
 where role in ('admin','teacher') order by created_at;
