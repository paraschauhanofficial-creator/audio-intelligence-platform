-- supabase/studio-docs.sql
-- Contracts (agreements) and invoices for Studio Session clients. Run once in Supabase → SQL Editor.
-- Safe to run again. Changes no existing data.
--
-- • studio_documents: one row per contract / invoice. The whole document (parties, package, terms,
--   line items…) is kept in `data`, so every field stays editable. Numbers (NOK-AG-2026-001,
--   NOK-INV-2026-001) are given when a document is issued.
-- • studio_doc_settings: the admin's saved defaults (studio details, price list, terms).
-- Row level security ON: a client can read only their own documents once issued (never drafts).
-- All writes go through the server (/api/docs), which checks the admin role.

create table if not exists public.studio_documents (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,     -- the client
  kind        text not null check (kind in ('contract', 'invoice')),
  status      text not null default 'draft' check (status in ('draft', 'issued', 'paid', 'void')),
  number      text unique,
  title       text not null default '' check (char_length(title) <= 160),
  data        jsonb not null default '{}'::jsonb,
  total       numeric(12, 2) not null default 0,
  issued_at   timestamptz,
  paid_at     timestamptz,
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists studio_documents_user on public.studio_documents (user_id, created_at desc);
create index if not exists studio_documents_kind on public.studio_documents (kind, number);

create table if not exists public.studio_doc_settings (
  id          text primary key,
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);

alter table public.studio_documents   enable row level security;
alter table public.studio_doc_settings enable row level security;

drop policy if exists "own issued studio documents" on public.studio_documents;
create policy "own issued studio documents" on public.studio_documents for select to authenticated
  using (auth.uid() = user_id and status <> 'draft');
-- studio_doc_settings: no policies → only the server (service role) can read or write it.

-- check: should list both tables with row level security on
select tablename, rowsecurity from pg_tables where schemaname = 'public' and tablename in ('studio_documents', 'studio_doc_settings') order by 1;
