-- supabase/ledger.sql
-- The admin ledger (account book). Run once in Supabase → SQL Editor. Safe to run again; changes no existing data.
--
-- One row per money movement. Income from a paid invoice is added automatically (doc_id = the invoice) and
-- removed again if the invoice is marked unpaid or voided; expenses and other income are added by hand.
-- Financial year April–March. GST is not split out (amounts are recorded in full).
-- Row level security ON with no policies: only the server (admins, via /api/ledger) can read or write it.

create table if not exists public.ledger_entries (
  id          uuid primary key default gen_random_uuid(),
  entry_date  date not null,
  type        text not null check (type in ('income', 'expense')),
  category    text not null check (char_length(category) between 1 and 60),
  description text not null default '' check (char_length(description) <= 200),
  party       text not null default '' check (char_length(party) <= 120),        -- client or vendor
  client_id   uuid references auth.users(id) on delete set null,
  doc_id      uuid unique references public.studio_documents(id) on delete set null, -- the paid invoice, if any
  doc_number  text,
  amount      numeric(12, 2) not null check (amount > 0),
  method      text not null default '',
  reference   text not null default '',
  notes       text not null default '' check (char_length(notes) <= 1000),
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists ledger_entries_date on public.ledger_entries (entry_date desc);
create index if not exists ledger_entries_type on public.ledger_entries (type, category);

alter table public.ledger_entries enable row level security;

-- invoices already marked paid before the ledger existed → add them once (skips any already there)
insert into public.ledger_entries (entry_date, type, category, description, party, client_id, doc_id, doc_number, amount)
select (coalesce(d.paid_at, d.updated_at) at time zone 'Asia/Kolkata')::date, 'income',
       case d.data->>'category' when 'platform' then 'Platform subscription' when 'other' then 'Other income' else 'Studio Session' end,
       left(coalesce(d.number, 'Invoice') || ' · ' || coalesce(d.data->'items'->0->>'desc', d.title), 200),
       left(coalesce(d.data->'client'->>'name', ''), 120), d.user_id, d.id, d.number, d.total
from public.studio_documents d
where d.kind = 'invoice' and d.status = 'paid' and d.total > 0
  and not exists (select 1 from public.ledger_entries l where l.doc_id = d.id);

-- check: the table, row level security on, and how many entries
select 'ledger_entries' as "table", (select relrowsecurity from pg_class where oid = 'public.ledger_entries'::regclass) as rls_on,
       (select count(*) from public.ledger_entries) as entries;
