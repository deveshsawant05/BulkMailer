begin;

create table public.recipient_suppressions (
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and length(email) between 1 and 254),
  reason text not null check (reason in ('manual', 'opt_out', 'invalid_address')),
  created_at timestamptz not null default now(),
  primary key (user_id, email)
);

alter table public.recipient_suppressions enable row level security;
revoke all on public.recipient_suppressions from public, anon, authenticated, service_role;
grant select, insert, delete on public.recipient_suppressions to bulkmailer_app;
create policy suppression_owner on public.recipient_suppressions to bulkmailer_app
using (user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid)
with check (user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid);

commit;
