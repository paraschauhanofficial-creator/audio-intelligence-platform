-- NOKASHI — support chats (run once in the Supabase SQL editor).
-- Every support request becomes a conversation: the user and the admin reply in turns.
-- Reads: users see only their own requests and messages (RLS). All writes go through /api/support (service role).

create table if not exists public.support_messages (
  id          uuid primary key default gen_random_uuid(),
  ticket_id   uuid not null references public.support_tickets(id) on delete cascade,
  author_id   uuid references auth.users(id) on delete set null,
  from_admin  boolean not null default false,
  body        text not null check (char_length(body) between 1 and 5000),
  created_at  timestamptz not null default now()
);
create index if not exists support_messages_ticket on public.support_messages (ticket_id, created_at);

alter table public.support_tickets add column if not exists last_message_at timestamptz not null default now();
alter table public.support_tickets add column if not exists user_unread int not null default 0;
alter table public.support_tickets add column if not exists admin_unread int not null default 1;

alter table public.support_messages enable row level security;
drop policy if exists "own support messages" on public.support_messages;
create policy "own support messages" on public.support_messages for select
  using (exists (select 1 from public.support_tickets t where t.id = ticket_id and t.user_id = auth.uid()));

-- the first message of requests sent before chats existed
insert into public.support_messages (ticket_id, author_id, from_admin, body, created_at)
select t.id, t.user_id, false, t.message, t.created_at from public.support_tickets t
where t.message is not null and not exists (select 1 from public.support_messages m where m.ticket_id = t.id);
insert into public.support_messages (ticket_id, author_id, from_admin, body, created_at)
select t.id, null, true, t.admin_reply, coalesce(t.updated_at, t.created_at) from public.support_tickets t
where coalesce(t.admin_reply, '') <> '' and not exists (select 1 from public.support_messages m where m.ticket_id = t.id and m.from_admin);

-- notifications may carry the 'support' type (keeps every type already allowed)
do $$
declare def text;
begin
  select pg_get_constraintdef(oid) into def from pg_constraint
   where conname = 'notifications_type_check' and conrelid = 'public.notifications'::regclass;
  if def is null or def like '%''support''%' then return; end if;
  execute 'alter table public.notifications drop constraint notifications_type_check';
  execute 'alter table public.notifications add constraint notifications_type_check '
          || regexp_replace(def, '\]\)', ', ''support''::text])');
end $$;

-- check
select 'support_messages table' as item, (to_regclass('public.support_messages') is not null)::text as ok
union all select 'rls on', (select relrowsecurity::text from pg_class where relname = 'support_messages')
union all select 'support type allowed', (select (pg_get_constraintdef(oid) like '%''support''%')::text from pg_constraint where conname = 'notifications_type_check');
