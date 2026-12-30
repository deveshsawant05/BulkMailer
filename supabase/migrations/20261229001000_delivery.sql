begin;

create table private.delivery_executions (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null,
  purpose text not null default 'campaign' check (purpose in ('campaign','test')),
  live_approval_id uuid unique,
  check (live_approval_id is null or purpose = 'campaign'),
  test_evidence text,
  test_attachment_ids uuid[] not null default '{}',
  check ((purpose = 'test') = (test_evidence is not null)),
  user_id uuid not null,
  connection_id uuid not null,
  mailbox_id uuid not null references private.gmail_mailboxes(id),
  execution_environment text not null default 'development' check (execution_environment = 'development'),
  started_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  foreign key (user_id, connection_id) references public.gmail_connections(user_id, id)
);
create unique index delivery_single_launch on private.delivery_executions (campaign_id)
  where purpose = 'campaign';
create unique index delivery_active_mailbox on private.delivery_executions (mailbox_id)
  where finished_at is null;

create table private.delivery_messages (
  id uuid primary key default gen_random_uuid(),
  execution_id uuid not null references private.delivery_executions(id),
  recipient_id uuid not null,
  state text not null default 'pending'
    check (state in ('pending','processing','submitting','accepted','failed','uncertain','blocked')),
  claim_id uuid,
  deadline timestamptz,
  publication_due timestamptz not null default clock_timestamp(),
  unique (execution_id, recipient_id),
  check ((state in ('processing','submitting')) = (claim_id is not null)),
  check ((claim_id is null) = (deadline is null))
);
create index delivery_publication on private.delivery_messages (publication_due, id)
  where state = 'pending';
create index delivery_expired_claims on private.delivery_messages (deadline)
  where state in ('processing','submitting');

create table private.delivery_envelopes (
  message_id uuid not null references private.delivery_messages(id),
  kind text not null check (kind in ('to','cc','bcc')),
  address text not null,
  primary key (message_id, address)
);

create table private.delivery_attempts (
  message_id uuid primary key references private.delivery_messages(id),
  authorized_at timestamptz not null default clock_timestamp(),
  live_approval_id uuid unique,
  finished_at timestamptz,
  outcome text check (outcome in ('accepted','failed','uncertain')),
  provider_message_id text,
  check ((outcome is not null) = (finished_at is not null)),
  check ((outcome is not distinct from 'accepted') = (provider_message_id is not null))
);

alter table private.delivery_executions enable row level security;
alter table private.delivery_messages enable row level security;
alter table private.delivery_envelopes enable row level security;
alter table private.delivery_attempts enable row level security;
revoke all on private.delivery_executions, private.delivery_messages,
  private.delivery_envelopes, private.delivery_attempts
  from public, anon, authenticated, service_role, bulkmailer_app, bulkmailer_gmail_writer;

-- Child writers take the same campaign lock as launch. Recheck after waiting.
create function private.require_draft_for_delivery() returns trigger
language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  if tg_table_name = 'campaigns' then
    if exists (select 1 from private.delivery_executions where campaign_id = old.id and purpose = 'campaign')
      and (tg_op = 'DELETE' or (to_jsonb(new) - array['status','finished_at','updated_at'])
        is distinct from (to_jsonb(old) - array['status','finished_at','updated_at'])) then
      raise exception 'Campaign composition is immutable' using errcode = '55000';
    end if;
  else
    target := case when tg_op = 'INSERT' then new.campaign_id else old.campaign_id end;
    perform 1 from public.campaigns where id = target for update;
    if exists (select 1 from private.delivery_executions where campaign_id = target and purpose = 'campaign') then
      raise exception 'Campaign composition is immutable' using errcode = '55000';
    end if;
    if tg_op = 'UPDATE' and new.campaign_id is distinct from old.campaign_id then
      raise exception 'Campaign composition cannot be moved' using errcode = '55000';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

-- Protect Phase 10 launches while retaining legacy non-draft campaign behavior.
create trigger delivery_immutable_campaign before update or delete on public.campaigns
  for each row when (old.status <> 'DRAFT' and old.started_at is not null)
  execute function private.require_draft_for_delivery();
create trigger delivery_immutable_recipient before insert or update or delete on public.campaign_recipients
  for each row execute function private.require_draft_for_delivery();
create trigger delivery_immutable_attachment before insert or delete or update on public.campaign_attachments
  for each row execute function private.require_draft_for_delivery();
create trigger delivery_immutable_mapping before insert or delete or update on public.campaign_recipient_attachments
  for each row execute function private.require_draft_for_delivery();

create function private.lock_delivery_suppression() returns trigger
language plpgsql security definer set search_path = '' as $$
declare owner_id uuid;
begin
  owner_id := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  perform pg_advisory_xact_lock(hashtextextended('delivery-suppression:' || owner_id::text, 0));
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function private.lock_delivery_suppression() from public, anon, authenticated, service_role;
create trigger delivery_suppression_boundary
before insert or update or delete on public.recipient_suppressions
for each row execute function private.lock_delivery_suppression();
create function private.launch_delivery(p_campaign uuid, p_sender uuid, p_messages integer, p_addresses integer, p_live_approval uuid default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
  mailbox uuid;
  launched_id uuid;
begin
  perform 1 from public.campaigns
  where id = p_campaign and user_id = owner_id and status = 'DRAFT'
    and gmail_connection_id = p_sender for update;
  if not found or exists (select 1 from public.account_controls where user_id = owner_id and suspended_at is not null)
  then return false; end if;

  select mailbox_id into mailbox from public.gmail_connections
  where id = p_sender and user_id = owner_id and disconnected_at is null
    and authorization_status = 'connected' for share;
  if mailbox is null then return false; end if;
  perform 1 from private.gmail_mailboxes where id = mailbox for update;
  if exists (select 1 from private.gmail_verification_attempts where mailbox_id = mailbox
    and outcome = 'uncertain' and attempted_at > clock_timestamp() - interval '1 minute')
  then return false; end if;

  perform pg_advisory_xact_lock(hashtextextended('delivery-suppression:' || owner_id::text, 0));

  if exists (
    select 1 from public.campaign_recipients r
    cross join lateral unnest(array[r.recipient_email] || r.cc || r.bcc) a(address)
    join public.recipient_suppressions s on s.user_id = owner_id and s.email = lower(btrim(a.address))
    where r.campaign_id = p_campaign and r.included
  ) then return false; end if;

  if p_live_approval is not null and (p_messages is distinct from 1 or p_addresses not between 1 and 3)
    then return false; end if;
  insert into private.delivery_executions (campaign_id, user_id, connection_id, mailbox_id, live_approval_id)
    values (p_campaign, owner_id, p_sender, mailbox, p_live_approval) on conflict do nothing returning id into launched_id;
  if not found then return false; end if;

  insert into private.delivery_messages (execution_id, recipient_id)
    select launched_id, id from public.campaign_recipients
    where campaign_id = p_campaign and included;
  if p_messages is null or p_messages <= 0 or p_messages <>
    (select count(*) from private.delivery_messages where delivery_messages.execution_id = launched_id)
  then raise exception 'Launch count changed' using errcode = '22023'; end if;

  insert into private.delivery_envelopes (message_id, kind, address)
    select m.id, e.kind, lower(btrim(e.address))
    from private.delivery_messages m join public.campaign_recipients r on r.id = m.recipient_id
    cross join lateral (
      select 'to' as kind, r.recipient_email as address
      union all select 'cc', unnest(r.cc)
      union all select 'bcc', unnest(r.bcc)
    ) e where m.execution_id = launched_id;

  if p_addresses is null or p_addresses <>
    (select count(*) from private.delivery_envelopes e join private.delivery_messages m on m.id = e.message_id
     where m.execution_id = launched_id)
  then raise exception 'Launch count changed' using errcode = '22023'; end if;

  update public.campaigns set status = 'QUEUED', started_at = clock_timestamp()
    where id = p_campaign;
  return true;
end;
$$;

create function private.delivery_claim(p_message uuid)
returns table (claim uuid, campaign uuid, recipient uuid, owner_id uuid, sender uuid,
  purpose text, evidence text, test_addresses text[], attachment_ids uuid[], live_approval_id uuid)
language sql security definer set search_path = '' as $$
  update private.delivery_messages m set state = 'processing', claim_id = gen_random_uuid(),
    deadline = clock_timestamp() + interval '2 minutes'
  from private.delivery_executions x where m.id = p_message and m.state = 'pending'
    and x.id = m.execution_id and x.finished_at is null and x.execution_environment = 'development'
  returning m.claim_id, x.campaign_id, m.recipient_id, x.user_id, x.connection_id,
    x.purpose, x.test_evidence,
    array(select e.address from private.delivery_envelopes e where e.message_id = m.id and x.purpose = 'test'),
    x.test_attachment_ids, x.live_approval_id;
$$;

create function private.delivery_authorize(p_message uuid, p_claim uuid, p_live_approval uuid default null, p_sender_version text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare execution private.delivery_executions;
begin
  select x.* into execution from private.delivery_messages m
  join private.delivery_executions x on x.id = m.execution_id
  where m.id = p_message and m.state = 'processing' and m.claim_id = p_claim and x.execution_environment = 'development'
    and m.deadline > clock_timestamp() for update of m;
  if not found or execution.live_approval_id is distinct from p_live_approval then return false; end if;
  perform 1 from public.gmail_connections where id = execution.connection_id
    and user_id = execution.user_id and mailbox_id = execution.mailbox_id
    and disconnected_at is null and authorization_status = 'connected'
    and (p_live_approval is null or authorization_changed_at = p_sender_version::timestamptz) for share;
  if not found then
    update private.delivery_messages set state = 'blocked', deadline = null, claim_id = null
    where id = p_message;
    return false;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('delivery-suppression:' || execution.user_id::text, 0));
  if (execution.purpose = 'test' and not exists (
    select 1 from auth.users u join private.delivery_envelopes e on e.message_id = p_message
      and e.kind = 'to' and e.address = lower(btrim(u.email))
    where u.id = execution.user_id and u.email_confirmed_at is not null
  )) or exists (
    select 1 from public.account_controls where user_id = execution.user_id and suspended_at is not null
  ) or exists (
    select 1 from private.delivery_envelopes e join public.recipient_suppressions s
      on s.user_id = execution.user_id and s.email = e.address where e.message_id = p_message
  ) then
    update private.delivery_messages set state = 'blocked', deadline = null, claim_id = null
    where id = p_message;
    return false;
  end if;

  insert into private.delivery_attempts (message_id, live_approval_id)
    values (p_message, execution.live_approval_id);
  update private.delivery_messages set state = 'submitting',
    deadline = clock_timestamp() + interval '1 minute' where id = p_message;
  return true;
end;
$$;

create function private.delivery_finish(p_message uuid, p_claim uuid, p_state text, p_provider_id text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare previous_state text;
begin
  select state into previous_state from private.delivery_messages
    where id = p_message and claim_id = p_claim and deadline > clock_timestamp() for update;
  if not found then return false; end if;
  if (previous_state = 'processing' and p_state in ('blocked','failed')) or
    (previous_state = 'submitting' and p_state in ('accepted','failed','uncertain')) then
    update private.delivery_messages set state = p_state, deadline = null, claim_id = null
      where id = p_message;
    if previous_state = 'submitting' then
      update private.delivery_attempts set outcome = p_state, finished_at = clock_timestamp(),
        provider_message_id = p_provider_id where message_id = p_message;
    end if;
    return true;
  end if;
  return false;
end;
$$;

create function private.delivery_publication_batch()
returns table (message_id uuid)
language plpgsql security definer set search_path = '' as $$
begin
  with expired as (
    select id, state from private.delivery_messages
    where state in ('processing','submitting') and deadline <= clock_timestamp()
    order by deadline limit 100 for update skip locked
  ), recovered as (
    update private.delivery_messages m set
      state = case when e.state = 'submitting' then 'uncertain' else 'pending' end,
      claim_id = null, deadline = null, publication_due = clock_timestamp()
    from expired e where m.id = e.id returning m.id, m.state
  )
  update private.delivery_attempts a set outcome = 'uncertain', finished_at = clock_timestamp()
    from recovered r where a.message_id = r.id and r.state = 'uncertain';

  with finished as (
    update private.delivery_executions x set finished_at = clock_timestamp()
    where finished_at is null and not exists (
      select 1 from private.delivery_messages m where m.execution_id = x.id
        and m.state in ('pending','processing','submitting','uncertain')
    ) returning x.campaign_id, x.finished_at, x.purpose
  )
  update public.campaigns c set status = 'COMPLETED', finished_at = f.finished_at
    from finished f where c.id = f.campaign_id and f.purpose = 'campaign';

  return query with due as (
    select id from private.delivery_messages where state = 'pending'
      and publication_due <= clock_timestamp()
    order by publication_due, id limit 50 for update skip locked
  )
  update private.delivery_messages m set publication_due = clock_timestamp() + interval '30 seconds'
    from due where due.id = m.id returning m.id;
end;
$$;

revoke all on function private.require_draft_for_delivery(),
  private.launch_delivery(uuid, uuid, integer, integer, uuid),
  private.delivery_claim(uuid), private.delivery_authorize(uuid, uuid, uuid, text),
  private.delivery_finish(uuid, uuid, text, text), private.delivery_publication_batch()
  from public, anon, authenticated, service_role;
grant usage on schema private to bulkmailer_app;
grant execute on function private.launch_delivery(uuid, uuid, integer, integer, uuid) to bulkmailer_app;
grant execute on function private.delivery_claim(uuid), private.delivery_authorize(uuid, uuid, uuid, text),
  private.delivery_finish(uuid, uuid, text, text), private.delivery_publication_batch()
  to bulkmailer_gmail_writer;

create function private.delivery_progress(p_campaign uuid, p_query text, p_after integer)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'mode', case when x.live_approval_id is null then 'synthetic' else 'controlled' end,
    'state', case when x.finished_at is null then 'active' else 'finished' end,
    'counts', (select jsonb_object_agg(state, total) from (
      select state, count(*) as total from private.delivery_messages
      where execution_id = x.id group by state
    ) totals),
    'rows', coalesce((select jsonb_agg(delivery_row order by delivery_row.position) from (
      select r.row_index as position, e.address, m.state
      from private.delivery_messages m
      join private.delivery_envelopes e on e.message_id = m.id and e.kind = 'to'
      join public.campaign_recipients r on r.id = m.recipient_id
      where m.execution_id = x.id and r.row_index > p_after
        and strpos(e.address, lower(p_query)) > 0
      order by r.row_index limit 50
    ) delivery_row), '[]'::jsonb)
  ) from private.delivery_executions x where x.campaign_id = p_campaign and x.purpose = 'campaign'
    and x.user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    and x.execution_environment = 'development';
$$;
revoke all on function private.delivery_progress(uuid,text,integer)
  from public, anon, authenticated, service_role;
grant execute on function private.delivery_progress(uuid,text,integer) to bulkmailer_app;
create function private.delivery_test_destination() returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  return (select lower(btrim(email)) from auth.users where email_confirmed_at is not null
    and id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid);
end;
$$;

create function private.launch_delivery_test(p_campaign uuid, p_recipient uuid, p_sender uuid,
  p_address text, p_evidence text, p_files uuid[]) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
  mailbox uuid;
  execution uuid;
  message uuid;
begin
  perform 1 from public.campaigns c join public.campaign_recipients r on r.campaign_id = c.id
  where c.id = p_campaign and c.user_id = owner_id and c.status = 'DRAFT' and r.id = p_recipient
    and c.gmail_connection_id = p_sender for update of c;
  if not found or p_address is null or private.delivery_test_destination() is distinct from p_address
    or p_evidence is null or p_evidence !~ '^[0-9a-f]{64}$'
    or exists (select 1 from public.account_controls where user_id = owner_id and suspended_at is not null)
  then return null; end if;

  select mailbox_id into mailbox from public.gmail_connections
    where id = p_sender and user_id = owner_id and disconnected_at is null
    and authorization_status = 'connected' for share;
  if mailbox is null then return null; end if;
  perform 1 from private.gmail_mailboxes where id = mailbox for update;
  if exists (select 1 from private.gmail_verification_attempts where mailbox_id = mailbox
    and outcome = 'uncertain' and attempted_at > clock_timestamp() - interval '1 minute')
  then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('delivery-suppression:' || owner_id::text, 0));
  if exists (select 1 from public.recipient_suppressions where user_id = owner_id and email = p_address)
  then return null; end if;

  insert into private.delivery_executions
    (campaign_id, user_id, connection_id, mailbox_id, purpose, test_evidence, test_attachment_ids)
  values (p_campaign, owner_id, p_sender, mailbox, 'test', p_evidence, p_files)
    on conflict do nothing returning id into execution;
  if execution is null then return null; end if;

  insert into private.delivery_messages (execution_id, recipient_id)
    values (execution, p_recipient) returning id into message;
  insert into private.delivery_envelopes (message_id, kind, address) values (message, 'to', p_address);
  return execution;
end;
$$;

create function private.delivery_test_progress(p_campaign uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('state', m.state, 'address', e.address)
  from private.delivery_executions x join private.delivery_messages m on m.execution_id = x.id
  join private.delivery_envelopes e on e.message_id = m.id and e.kind = 'to'
  where x.campaign_id = p_campaign and x.purpose = 'test'
    and x.user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    and x.execution_environment = 'development' order by x.started_at desc limit 1;
$$;

revoke all on function private.delivery_test_destination(),
  private.launch_delivery_test(uuid,uuid,uuid,text,text,uuid[]), private.delivery_test_progress(uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.delivery_test_destination(),
  private.launch_delivery_test(uuid,uuid,uuid,text,text,uuid[]), private.delivery_test_progress(uuid)
  to bulkmailer_app;
create function private.delivery_gmail_credential(p_message uuid, p_claim uuid, p_approval uuid,
  p_client text, p_scope text)
returns table (ciphertext text, version text)
language sql security definer set search_path = '' as $$
  select g.encrypted_refresh_token, c.authorization_changed_at::text
  from private.delivery_messages m join private.delivery_executions x on x.id = m.execution_id
  join public.gmail_connections c on c.id = x.connection_id and c.user_id = x.user_id
    and c.mailbox_id = x.mailbox_id and c.disconnected_at is null and c.authorization_status = 'connected'
  left join private.gmail_credentials g on g.connection_id = c.id and g.oauth_client_id = p_client and g.scope = p_scope
  where m.id = p_message and m.claim_id = p_claim and m.state = 'processing'
    and m.deadline > clock_timestamp() and x.live_approval_id = p_approval
    and x.execution_environment = 'development';
$$;

create function private.delivery_gmail_reconnect(p_message uuid, p_claim uuid, p_version text)
returns void language sql security definer set search_path = '' as $$
  update public.gmail_connections c set authorization_status = 'reconnect_required',
    authorization_changed_at = clock_timestamp()
  from private.delivery_messages m join private.delivery_executions x on x.id = m.execution_id
  where m.id = p_message and m.claim_id = p_claim and m.state in ('processing','submitting')
    and m.deadline > clock_timestamp() and x.live_approval_id is not null
    and c.id = x.connection_id and c.user_id = x.user_id and c.mailbox_id = x.mailbox_id
    and c.disconnected_at is null and c.authorization_status = 'connected'
    and c.authorization_changed_at = p_version::timestamptz;
$$;

revoke all on function private.delivery_gmail_credential(uuid,uuid,uuid,text,text),
  private.delivery_gmail_reconnect(uuid,uuid,text) from public, anon, authenticated, service_role;
grant execute on function private.delivery_gmail_credential(uuid,uuid,uuid,text,text),
  private.delivery_gmail_reconnect(uuid,uuid,text) to bulkmailer_gmail_writer;
create or replace function private.claim_gmail_verification(p_user uuid, p_connection uuid, p_client text, p_scope text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  target public.gmail_connections%rowtype;
  refresh_ciphertext text;
  operation_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 515));
  if exists (select 1 from public.account_controls where user_id = p_user and suspended_at is not null) then
    return jsonb_build_object('status', 'unavailable');
  end if;
  select * into target from public.gmail_connections
    where user_id = p_user and id = p_connection and disconnected_at is null;
  if not found or target.mailbox_id is null or target.authorization_status <> 'verification_pending' then
    return jsonb_build_object('status', 'unavailable');
  end if;
  select encrypted_refresh_token into refresh_ciphertext from private.gmail_credentials
    where connection_id = target.id and oauth_client_id = p_client and scope = p_scope;
  if refresh_ciphertext is null then
    update public.gmail_connections set authorization_status = 'reconnect_required',
      authorization_changed_at = clock_timestamp() where id = target.id;
    return jsonb_build_object('status', 'reconnect_required');
  end if;
  perform 1 from private.gmail_mailboxes where id = target.mailbox_id for update;
  if exists (select 1 from private.delivery_executions
    where mailbox_id = target.mailbox_id and finished_at is null) then
    return jsonb_build_object('status', 'try_later');
  end if;
  if exists (select 1 from private.gmail_verification_attempts
    where mailbox_id = target.mailbox_id and attempted_at > clock_timestamp() - interval '24 hours')
    or (select count(*) from private.gmail_verification_attempts
      where user_id = p_user and attempted_at > clock_timestamp() - interval '24 hours') >= 5
  then return jsonb_build_object('status', 'try_later'); end if;
  insert into private.gmail_verification_attempts
    (mailbox_id, user_id, connection_id, authorization_changed_at)
    values (target.mailbox_id, p_user, p_connection, target.authorization_changed_at) returning id into operation_id;
  return jsonb_build_object('status', 'claimed', 'operation_id', operation_id,
    'email', target.gmail_email, 'refresh_ciphertext', refresh_ciphertext);
end;
$$;

create view private.delivery_usage as
  select x.mailbox_id, x.user_id, x.purpose,
    case when a.live_approval_id is null then 'synthetic' else 'gmail' end as provider,
    a.authorized_at, a.outcome, 1 as messages,
    (select count(*) from private.delivery_envelopes e where e.message_id = a.message_id) as envelope_addresses
  from private.delivery_attempts a
  join private.delivery_messages m on m.id = a.message_id
  join private.delivery_executions x on x.id = m.execution_id
  union all
  select v.mailbox_id, v.user_id, 'verification', 'gmail', v.attempted_at, v.outcome, 1, 1
  from private.gmail_verification_attempts v;

revoke all on private.delivery_usage from public, anon, authenticated, service_role,
  bulkmailer_app, bulkmailer_gmail_writer;
commit;
