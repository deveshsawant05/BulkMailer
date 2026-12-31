begin;

-- Policy changes are restricted to database operators. A higher ceiling requires
-- documented evidence that the specific mailbox has the paid limits in effect.
create table private.gmail_mailbox_quota_policies (
  mailbox_id uuid primary key references private.gmail_mailboxes(id),
  message_limit integer not null check (message_limit between 1 and 2000),
  address_limit integer not null check (address_limit between 1 and 3000),
  unique_limit integer not null check (unique_limit between 1 and 2000),
  evidence text not null check (length(btrim(evidence)) > 0),
  check (message_limit > 500 or unique_limit <= 500)
);
alter table private.gmail_mailbox_quota_policies enable row level security;
revoke all on private.gmail_mailbox_quota_policies
  from public, anon, authenticated, service_role, bulkmailer_app, bulkmailer_gmail_writer;

alter table private.gmail_verification_attempts add column envelope_address text;
alter table private.delivery_executions add column quota_wait_until timestamptz;
create index delivery_execution_mailbox_history on private.delivery_executions (mailbox_id);

-- Every address is charged against the external dimension because the
-- application cannot establish a Workspace organization's primary domain.
-- Legacy verification without an address still consumes one distinct slot.
create function private.gmail_quota_wait(
  p_mailbox uuid, p_addresses text[], p_synthetic boolean
) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  checked_at timestamptz;
  messages integer := 500;
  addresses integer := 3000;
  recipients integer := 500;
  next_check timestamptz;
begin
  perform 1 from private.gmail_mailboxes where id = p_mailbox for update;
  if not found then return 'infinity'::timestamptz; end if;
  checked_at := clock_timestamp();

  select coalesce(p.message_limit, 500), coalesce(p.address_limit, 3000),
    coalesce(p.unique_limit, 500)
    into messages, addresses, recipients
  from private.gmail_mailboxes m
  left join private.gmail_mailbox_quota_policies p on p.mailbox_id = m.id
  where m.id = p_mailbox;
  if coalesce(cardinality(p_addresses), 0) not between 1 and least(500, addresses, recipients)
  then return 'infinity'::timestamptz; end if;

  with usage as materialized (
    select a.message_id as id, false as verification,
      coalesce(a.finished_at, a.authorized_at + interval '1 minute') as charged_at,
      array(select e.address from private.delivery_envelopes e where e.message_id = a.message_id) as envelope
    from private.delivery_executions x
    join private.delivery_messages m on m.execution_id = x.id
    join private.delivery_attempts a on a.message_id = m.id
    where x.mailbox_id = p_mailbox and (p_synthetic or a.live_approval_id is not null)
      and a.outcome is distinct from 'failed'
      and coalesce(a.finished_at, a.authorized_at + interval '1 minute') > checked_at - interval '24 hours'
    union all
    select v.id, true, v.attempted_at + interval '1 minute', array[v.envelope_address]
    from private.gmail_verification_attempts v
    where v.mailbox_id = p_mailbox and v.outcome <> 'rejected'
      and v.attempted_at > checked_at - interval '24 hours' - interval '1 minute'
  ), distinct_addresses as (
    select address from usage cross join lateral unnest(envelope) as e(address)
    where address is not null
    union
    select unnest(p_addresses)
  )
  select min(charged_at) + interval '24 hours' into next_check
  from usage
  having count(*) + 1 > messages
    or coalesce(sum(cardinality(envelope)), 0) + cardinality(p_addresses) > addresses
    or (select count(*) from distinct_addresses)
      + count(*) filter (where verification and envelope[1] is null) > recipients;
  return next_check;
end;
$$;

revoke all on function private.gmail_quota_wait(uuid,text[],boolean)
  from public, anon, authenticated, service_role, bulkmailer_app, bulkmailer_gmail_writer;

create or replace function private.delivery_authorize(p_message uuid, p_claim uuid, p_live_approval uuid default null, p_sender_version text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  execution private.delivery_executions;
  wait_until timestamptz;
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
  perform 1 from private.gmail_mailboxes where id = execution.mailbox_id for update;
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

  wait_until := private.gmail_quota_wait(execution.mailbox_id,
    array(select e.address from private.delivery_envelopes e where e.message_id = p_message),
    execution.live_approval_id is null);
  if wait_until is not null then
    update private.delivery_messages set
      state = case when isfinite(wait_until) then 'pending' else 'blocked' end,
      deadline = null, claim_id = null
    where id = p_message;
    if isfinite(wait_until) then
      update private.delivery_executions set quota_wait_until = wait_until where id = execution.id;
    end if;
    return false;
  end if;

  update private.delivery_executions set quota_wait_until = null
    where id = execution.id and quota_wait_until is not null;
  insert into private.delivery_attempts (message_id, live_approval_id)
    values (p_message, execution.live_approval_id);
  update private.delivery_messages set state = 'submitting',
    deadline = clock_timestamp() + interval '1 minute' where id = p_message;
  return true;
end;
$$;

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
  if private.gmail_quota_wait(target.mailbox_id, array[lower(btrim(target.gmail_email))], false)
    is not null then return jsonb_build_object('status', 'try_later'); end if;
  insert into private.gmail_verification_attempts
    (mailbox_id, user_id, connection_id, authorization_changed_at, envelope_address)
    values (target.mailbox_id, p_user, p_connection, target.authorization_changed_at, lower(btrim(target.gmail_email))) returning id into operation_id;
  return jsonb_build_object('status', 'claimed', 'operation_id', operation_id,
    'email', target.gmail_email, 'refresh_ciphertext', refresh_ciphertext);
end;
$$;

create or replace function private.delivery_claim(p_message uuid)
returns table (claim uuid, campaign uuid, recipient uuid, owner_id uuid, sender uuid,
  purpose text, evidence text, test_addresses text[], attachment_ids uuid[], live_approval_id uuid)
language sql security definer set search_path = '' as $$
  update private.delivery_messages m set state = 'processing', claim_id = gen_random_uuid(),
    deadline = clock_timestamp() + interval '2 minutes'
  from private.delivery_executions x where m.id = p_message and m.state = 'pending'
    and (x.quota_wait_until is null or x.quota_wait_until <= clock_timestamp())
    and x.id = m.execution_id and x.finished_at is null and x.execution_environment = 'development'
  returning m.claim_id, x.campaign_id, m.recipient_id, x.user_id, x.connection_id,
    x.purpose, x.test_evidence,
    array(select e.address from private.delivery_envelopes e where e.message_id = m.id and x.purpose = 'test'),
    x.test_attachment_ids, x.live_approval_id;
$$;

create or replace function private.delivery_publication_batch()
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
    select m.id from private.delivery_messages m
    join private.delivery_executions x on x.id = m.execution_id
    where m.state = 'pending' and m.publication_due <= clock_timestamp()
      and x.finished_at is null
      and (x.quota_wait_until is null or x.quota_wait_until <= clock_timestamp())
    order by m.publication_due, m.id limit 50 for update of m skip locked
  )
  update private.delivery_messages m set publication_due = clock_timestamp() + interval '30 seconds'
    from due where due.id = m.id returning m.id;
end;
$$;

commit;
