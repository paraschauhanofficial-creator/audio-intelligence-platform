-- supabase/security-hardening.sql
-- Run once in Supabase → SQL Editor. Safe to run again. Changes no data.
--
-- 1) Only an admin can change anyone's role or plan.
--    The profile page lets a user rename themselves straight from the browser, so the
--    profiles table accepts updates from signed-in users. Without this guard, anyone
--    could open the browser console and make themselves "admin" or give themselves the
--    Studio plan. This trigger blocks that whatever the table's RLS policies say.
--    The server (service role) and this SQL editor are not affected.

create or replace function public.protect_profile_privileges()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- no end-user session (service role key, SQL editor, sign-up trigger): allowed
  if auth.uid() is null then
    return new;
  end if;

  -- admins may change anything (the admin panel goes through the server anyway)
  if exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- a user creating their own profile row always starts as a free user
    new.role := 'user';
    new.plan := 'free';
    return new;
  end if;

  if new.id is distinct from old.id
     or new.role is distinct from old.role
     or new.plan is distinct from old.plan
     or new.email is distinct from old.email then
    raise exception 'Only an admin can change role, plan or email' using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists protect_profile_privileges on public.profiles;
create trigger protect_profile_privileges
  before insert or update on public.profiles
  for each row execute function public.protect_profile_privileges();

-- 2) Every app table must have row level security switched on.
--    (Turning it on for a table that already has it changes nothing.)
alter table if exists public.profiles         enable row level security;
alter table if exists public.projects         enable row level security;
alter table if exists public.project_files    enable row level security;
alter table if exists public.project_stems    enable row level security;
alter table if exists public.notifications    enable row level security;
alter table if exists public.usage_events     enable row level security;
alter table if exists public.admin_audit_log  enable row level security;
alter table if exists public.support_tickets  enable row level security;
alter table if exists public.engine_runs      enable row level security;
alter table if exists public.engine_settings  enable row level security;
alter table if exists public.artist_watch     enable row level security;
alter table if exists public.artist_snapshots enable row level security;
alter table if exists public.social_accounts  enable row level security;
alter table if exists public.scheduled_posts  enable row level security;

-- 3) Report (read-only). Copy the result table and send it to Claude:
--    it lists every table's RLS state, every policy and every storage bucket.
select 'RLS' as kind, c.relname::text as name,
       case when c.relrowsecurity then 'on' else 'OFF' end as detail
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
union all
select 'POLICY', schemaname || '.' || tablename || ' · ' || policyname,
       cmd || ' · roles=' || array_to_string(roles, ',') ||
       ' · using=' || coalesce(qual, '-') || ' · check=' || coalesce(with_check, '-')
from pg_policies where schemaname in ('public', 'storage')
union all
select 'BUCKET', id::text,
       'public=' || public || ' · size_limit=' || coalesce(file_size_limit::text, 'none') ||
       ' · types=' || coalesce(array_to_string(allowed_mime_types, ','), 'any')
from storage.buckets
union all
select 'TRIGGER', event_object_table || ' · ' || trigger_name, action_timing || ' ' || event_manipulation
from information_schema.triggers where event_object_schema = 'public'
order by 1, 2;
