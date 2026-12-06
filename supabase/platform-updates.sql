-- NOKASHI — "What's new" notifications (run once in the Supabase SQL editor).
-- Lets the notifications table carry the 'platform_update' type, keeping every type it already allows.
do $$
declare def text;
begin
  select pg_get_constraintdef(oid) into def from pg_constraint
   where conname = 'notifications_type_check' and conrelid = 'public.notifications'::regclass;
  if def is null or def like '%platform_update%' then return; end if;
  execute 'alter table public.notifications drop constraint notifications_type_check';
  execute 'alter table public.notifications add constraint notifications_type_check '
          || regexp_replace(def, '\]\)', ', ''platform_update''::text])');
end $$;

-- check: should end with … 'platform_update'::text]
select pg_get_constraintdef(oid) as allowed_types from pg_constraint where conname = 'notifications_type_check';
