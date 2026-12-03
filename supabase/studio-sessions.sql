-- supabase/studio-sessions.sql
-- NOKASHI Sessions (Studio Session / Studio Session Admin). Run once in Supabase → SQL Editor.
-- Safe to run again. Changes no existing data.
--
-- 1) Session tables. Row level security ON: an artist can read only their own sessions,
--    files and notes; every write goes through the server (/api/sessions), which checks
--    ownership and the admin role. Admins see everything through the server.
-- 2) Storage: the old rules let ANY signed-in user read, upload or delete ANY file in the
--    "project-files" bucket. They are replaced with: your own folder ({your id}/…) only,
--    and admins everywhere. The app already keeps every file in the owner's folder.
-- 3) Notifications may now carry the type 'studio_session'.

create sequence if not exists public.studio_session_no;

create table if not exists public.studio_sessions (
  id               uuid primary key default gen_random_uuid(),
  code             text not null unique default ('NS-' || lpad(nextval('public.studio_session_no')::text, 3, '0')),
  user_id          uuid not null references auth.users(id) on delete cascade,
  title            text not null check (char_length(title) between 1 and 120),
  genre            text,
  bpm              smallint,
  song_key         text,
  brief            text check (char_length(brief) <= 4000),
  reference_url    text,
  status           text not null default 'active' check (status in ('active', 'delivered', 'cancelled')),
  stage            smallint not null default 1 check (stage between 1 and 9),
  stage_started_at timestamptz not null default now(),
  start_at         date not null default current_date,
  due_at           date not null,
  paused_days      smallint not null default 0,
  revisions_used   smallint not null default 0,
  delivered_at     timestamptz,
  payment          text not null default 'pending' check (payment in ('pending', 'paid', 'waived')),  -- charged separately from the plan
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
alter table public.studio_sessions add column if not exists payment text not null default 'pending';
create index if not exists studio_sessions_user on public.studio_sessions (user_id, created_at desc);
create index if not exists studio_sessions_active on public.studio_sessions (status, start_at, due_at);

create table if not exists public.studio_session_files (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.studio_sessions(id) on delete cascade,
  from_studio boolean not null default false,
  stage       smallint not null,
  name        text not null check (char_length(name) <= 200),
  path        text,                                   -- in bucket project-files, inside the artist's folder
  url         text,                                   -- or a link (Google Drive, WeTransfer, Dropbox…)
  size        bigint,
  created_at  timestamptz not null default now(),
  check (path is not null or url is not null)
);
create index if not exists studio_session_files_session on public.studio_session_files (session_id, created_at);

create table if not exists public.studio_session_notes (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.studio_sessions(id) on delete cascade,
  author_id   uuid references auth.users(id) on delete set null,
  from_studio boolean not null default false,
  body        text not null check (char_length(body) between 1 and 2000),
  created_at  timestamptz not null default now()
);
create index if not exists studio_session_notes_session on public.studio_session_notes (session_id, created_at);

-- days the studio can't work (gigs, travel): server only
create table if not exists public.studio_blocks (
  day    date primary key,
  reason text
);

alter table public.studio_sessions      enable row level security;
alter table public.studio_session_files enable row level security;
alter table public.studio_session_notes enable row level security;
alter table public.studio_blocks        enable row level security;

drop policy if exists "own studio sessions" on public.studio_sessions;
create policy "own studio sessions" on public.studio_sessions for select to authenticated using (auth.uid() = user_id);
drop policy if exists "own studio session files" on public.studio_session_files;
create policy "own studio session files" on public.studio_session_files for select to authenticated
  using (exists (select 1 from public.studio_sessions s where s.id = session_id and s.user_id = auth.uid()));
drop policy if exists "own studio session notes" on public.studio_session_notes;
create policy "own studio session notes" on public.studio_session_notes for select to authenticated
  using (exists (select 1 from public.studio_sessions s where s.id = session_id and s.user_id = auth.uid()));

-- 2) storage: own folder only (admins everywhere)
drop policy if exists project_files_read   on storage.objects;
drop policy if exists project_files_upload on storage.objects;
drop policy if exists project_files_delete on storage.objects;
drop policy if exists project_files_update on storage.objects;
create policy project_files_read on storage.objects for select to authenticated
  using (bucket_id = 'project-files' and ((storage.foldername(name))[1] = auth.uid()::text
         or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')));
create policy project_files_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'project-files' and ((storage.foldername(name))[1] = auth.uid()::text
         or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')));
create policy project_files_update on storage.objects for update to authenticated
  using (bucket_id = 'project-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy project_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'project-files' and ((storage.foldername(name))[1] = auth.uid()::text
         or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')));

-- 3) notifications: allow the 'studio_session' type
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type = any (array[
  'egress_warning_70', 'egress_limit_90', 'storage_warning_70', 'storage_limit_90', 'egress_blocked',
  'monthly_reset', 'plan_changed', 'login_summary', 'studio_session']));

-- check: should list 4 tables and 4 storage rules
select 'table' as kind, tablename as name from pg_tables where schemaname = 'public' and tablename like 'studio_%'
union all
select 'storage rule', policyname from pg_policies where schemaname = 'storage' and policyname like 'project_files_%'
order by 1, 2;
