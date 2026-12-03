-- supabase/fix-watch-and-engines.sql
-- Run once in Supabase → SQL Editor (paste all, press Run). Safe to run again. Changes no existing data.
--
-- 1) Studio watch tables (who is online, logins, security warnings). RLS on, no policies:
--    only the server (service role) can read or write them.
-- 2) Engine live feed: users must be able to read their OWN engine_runs rows, otherwise
--    Postgres RLS makes every heartbeat / "finished" update match 0 rows and runs never
--    show as live or finished on Admin → Engines.

create table if not exists public.user_presence (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  name        text,
  email       text,
  role        text,
  path        text,
  module      text,
  project_id  uuid,
  status      text not null default 'active',
  device      text,
  ip          text,
  started_at  timestamptz not null default now(),
  last_seen   timestamptz not null default now()
);
create index if not exists user_presence_last_seen on public.user_presence (last_seen desc);
alter table public.user_presence enable row level security;

create table if not exists public.admin_events (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  kind        text not null,
  severity    text not null default 'info',
  user_id     uuid,
  email       text,
  name        text,
  path        text,
  ip          text,
  detail      jsonb
);
create index if not exists admin_events_at on public.admin_events (at desc);
alter table public.admin_events enable row level security;

drop policy if exists "engine_runs select own" on public.engine_runs;
create policy "engine_runs select own" on public.engine_runs for select to authenticated using (auth.uid() = user_id);

-- check: should say 2 tables and 3 engine policies
select (select count(*) from pg_tables where schemaname = 'public' and tablename in ('user_presence', 'admin_events')) as watch_tables,
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'engine_runs') as engine_policies;
