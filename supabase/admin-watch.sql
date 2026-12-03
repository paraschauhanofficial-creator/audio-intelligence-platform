-- supabase/admin-watch.sql
-- Run once in Supabase → SQL Editor. Safe to run again. Changes no existing data.
--
-- Who is online (heartbeat from each signed-in browser) and the admin event feed
-- (logins + security warnings). Both tables have row level security ON and NO
-- policies: only the server (service role key) can read or write them, so ordinary
-- users can never see who is online or what was flagged.

create table if not exists public.user_presence (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  name        text,
  email       text,
  role        text,
  path        text,
  module      text,
  project_id  uuid,
  status      text not null default 'active',      -- active | away | offline
  device      text,
  ip          text,
  started_at  timestamptz not null default now(),  -- this session (since the login / return)
  last_seen   timestamptz not null default now()
);
create index if not exists user_presence_last_seen on public.user_presence (last_seen desc);
alter table public.user_presence enable row level security;

create table if not exists public.admin_events (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  kind        text not null,                       -- login | admin_probe | foreign_project | foreign_file | bad_oauth_state | rate_limited | invalid_session | devtools | cron_guess
  severity    text not null default 'info',        -- info | low | medium | high
  user_id     uuid,
  email       text,
  name        text,
  path        text,
  ip          text,
  detail      jsonb
);
create index if not exists admin_events_at on public.admin_events (at desc);
alter table public.admin_events enable row level security;

-- keep the feed small: anything older than 60 days can be removed by the server
