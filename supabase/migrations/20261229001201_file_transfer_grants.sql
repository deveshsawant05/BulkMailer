begin;

create table private.file_transfer_grants (
  token_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  scope text not null,
  payload jsonb not null,
  expires_at timestamptz not null default (clock_timestamp() + interval '2 minutes')
);
create index file_transfer_grants_owner on private.file_transfer_grants (user_id, expires_at);
alter table private.file_transfer_grants enable row level security;
create policy own_file_transfer_grants on private.file_transfer_grants
  for all to bulkmailer_app using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
revoke all on private.file_transfer_grants from public, anon, authenticated, service_role;
grant select, insert, delete on private.file_transfer_grants to bulkmailer_app;

commit;
