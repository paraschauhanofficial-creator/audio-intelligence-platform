-- supabase/grow-module.sql
-- Grow module: Trending · Artists · Publish.
-- Run once in Supabase → SQL Editor. Safe to run again.
--
-- Egress notes: every row here is tiny (no audio). Snapshots are one ~150-byte row
-- per artist per day; the app reads only (day, metrics) for the last 120 days.

-- ── Artists the user follows (incl. "me") ─────────────────────────────────
create table if not exists public.artist_watch (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users(id) on delete cascade,
  name               text not null,
  is_me              boolean not null default false,
  image              text,
  genre              text,
  deezer_id          bigint,
  itunes_id          bigint,
  spotify_id         text,
  youtube_channel_id text,
  lastfm_name        text,
  instagram_username text,
  created_at         timestamptz not null default now()
);
alter table public.artist_watch add column if not exists instagram_username text;
create index if not exists artist_watch_user on public.artist_watch(user_id);
create unique index if not exists artist_watch_one_me on public.artist_watch(user_id) where is_me;

alter table public.artist_watch enable row level security;
drop policy if exists "own artists" on public.artist_watch;
create policy "own artists" on public.artist_watch
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ── One row per artist per day → growth charts ────────────────────────────
create table if not exists public.artist_snapshots (
  artist_id  uuid not null references public.artist_watch(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  day        date not null default current_date,
  metrics    jsonb not null default '{}'::jsonb,
  primary key (artist_id, day)
);
alter table public.artist_snapshots enable row level security;
drop policy if exists "own snapshots" on public.artist_snapshots;
create policy "own snapshots" on public.artist_snapshots
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ── Connected accounts (tokens) — server only ─────────────────────────────
-- RLS on with NO policies: the browser can never read tokens; only the
-- service-role key used by /api/social/* can.
create table if not exists public.social_accounts (
  user_id       uuid not null references auth.users(id) on delete cascade,
  provider      text not null check (provider in ('youtube','instagram')),
  account_id    text,
  account_name  text,
  access_token  text,
  refresh_token text,
  expires_at    timestamptz,
  meta          jsonb,
  updated_at    timestamptz not null default now(),
  primary key (user_id, provider)
);
alter table public.social_accounts enable row level security;

-- ── Posts: compose once, publish automatically (connected accounts) or get a
-- reminder to post it yourself (no connection needed — "reminder" status), publish to YouTube + Instagram, now or later ─────
create table if not exists public.scheduled_posts (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  created_at    timestamptz not null default now(),
  scheduled_at  timestamptz not null default now(),
  status        text not null default 'draft'
                check (status in ('draft','scheduled','reminder','publishing','processing','published','partial','failed')),
  targets       text[] not null default '{}',
  caption       text not null default '',
  ig_kind       text check (ig_kind in ('reel','post','story')),
  yt            jsonb,
  media_path    text,
  media_type    text check (media_type in ('video','image')),
  media_name    text,
  media_size    bigint,
  results       jsonb not null default '{}'::jsonb
);
create index if not exists scheduled_posts_due on public.scheduled_posts(status, scheduled_at);
create index if not exists scheduled_posts_user on public.scheduled_posts(user_id, scheduled_at desc);

alter table public.scheduled_posts enable row level security;
drop policy if exists "own posts" on public.scheduled_posts;
create policy "own posts" on public.scheduled_posts
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
