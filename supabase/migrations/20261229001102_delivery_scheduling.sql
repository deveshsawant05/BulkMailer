begin;

alter table private.gmail_mailboxes add column provider_wait_until timestamptz;

grant select (timezone_override) on public.user_preferences to bulkmailer_app;

alter table private.delivery_executions
  add column eligible_at timestamptz not null default clock_timestamp(),
  add column acceptance_order bigint generated always as identity,
  add column scheduled_zone text,
  add column initial_deadline timestamptz,
  add column first_authorized_at timestamptz,
  add column disposition text not null default 'ready'
    check (disposition in ('ready','paused','cancelled','missed','reconnect','withdrawn')),
  add column holds_mailbox boolean not null default true,
  add column archived_at timestamptz;
update private.delivery_executions set eligible_at = started_at, first_authorized_at = started_at;

drop index private.delivery_active_mailbox;
create unique index delivery_active_mailbox on private.delivery_executions (mailbox_id)
  where finished_at is null and holds_mailbox;
drop index private.delivery_single_launch;
create unique index delivery_single_launch on private.delivery_executions (campaign_id)
  where purpose = 'campaign' and disposition <> 'withdrawn';
create index delivery_mailbox_candidates on private.delivery_executions
  (mailbox_id, eligible_at, acceptance_order, id)
  where finished_at is null and disposition = 'ready';

alter table private.delivery_messages add column retry_at timestamptz;
create table private.delivery_retry_history (
  message_id uuid not null references private.delivery_messages(id),
  attempt_number integer not null,
  authorized_at timestamptz not null,
  rejected_at timestamptz not null,
  retry_at timestamptz not null,
  primary key (message_id, attempt_number)
);
alter table private.delivery_retry_history enable row level security;
revoke all on private.delivery_retry_history
  from public, anon, authenticated, service_role, bulkmailer_app, bulkmailer_gmail_writer;

alter table private.delivery_messages drop constraint delivery_messages_state_check;
alter table private.delivery_messages add check
  (state in ('pending','processing','submitting','accepted','failed','uncertain','blocked','cancelled'));



create or replace function private.require_draft_for_delivery() returns trigger
language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  if tg_table_name = 'campaigns' then
    if exists (select 1 from private.delivery_executions where campaign_id = old.id and purpose = 'campaign' and disposition <> 'withdrawn')
      and (tg_op = 'DELETE' or (to_jsonb(new) - array['status','finished_at','updated_at'])
        is distinct from (to_jsonb(old) - array['status','finished_at','updated_at'])) then
      raise exception 'Campaign composition is immutable' using errcode = '55000';
    end if;
  else
    target := case when tg_op = 'INSERT' then new.campaign_id else old.campaign_id end;
    perform 1 from public.campaigns where id = target for update;
    if tg_table_name = 'campaign_attachments' and tg_op = 'UPDATE' then
      if (to_jsonb(new) - array['state','expired_at','cleanup_after'])
        = (to_jsonb(old) - array['state','expired_at','cleanup_after'])
      and ((old.state in ('pending','ready','deleting') and new.state = 'deleting')
        or (old.state = 'deleting' and new.state = 'expired'))
      and exists (select 1 from public.campaigns c where c.id = target
        and c.status in ('COMPLETED','FAILED')
        and c.finished_at <= now() - make_interval(days => old.retention_days))
      and not exists (select 1 from private.delivery_executions x
        where x.campaign_id = target and x.finished_at is null)
      then return new; end if;
    end if;
    if exists (select 1 from private.delivery_executions where campaign_id = target and purpose = 'campaign' and disposition <> 'withdrawn') then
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

create or replace function private.launch_delivery(p_campaign uuid, p_sender uuid, p_messages integer, p_addresses integer, p_live_approval uuid, p_due timestamptz, p_zone text, p_grace integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
  mailbox uuid;
  launched_id uuid;
begin
  if (p_due is null) <> (p_zone is null) or (p_due is not null and (
    p_live_approval is not null or not isfinite(p_due) or p_due <= clock_timestamp()
    or p_grace is null or p_grace not between 1 and 1440
    or not exists (select 1 from pg_timezone_names where name = p_zone)
  )) then return false; end if;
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
  insert into private.delivery_executions (campaign_id, user_id, connection_id, mailbox_id, live_approval_id,
    eligible_at, scheduled_zone, initial_deadline, holds_mailbox)
    values (p_campaign, owner_id, p_sender, mailbox, p_live_approval,
      coalesce(p_due, clock_timestamp()), p_zone, p_due + make_interval(mins => p_grace),
      p_live_approval is not null) on conflict do nothing returning id into launched_id;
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

  update public.campaigns set status = 'QUEUED', started_at = clock_timestamp(), scheduled_at = p_due
    where id = p_campaign;
  return true;
end;
$$;

create or replace function private.launch_delivery(p_campaign uuid, p_sender uuid,
  p_messages integer, p_addresses integer, p_live_approval uuid default null)
returns boolean language sql security definer set search_path = '' as $$
  select private.launch_delivery(p_campaign, p_sender, p_messages, p_addresses,
    p_live_approval, null, null, 15);
$$;

revoke all on function private.launch_delivery(uuid,uuid,integer,integer,uuid,timestamptz,text,integer)
  from public, anon, authenticated, service_role, bulkmailer_gmail_writer;
grant execute on function private.launch_delivery(uuid,uuid,integer,integer,uuid,timestamptz,text,integer)
  to bulkmailer_app;


create or replace function private.gmail_quota_wait(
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
  ), releases as (
    select charged_at,
      row_number() over (order by charged_at, verification, id) as released_messages,
      sum(cardinality(envelope)) over (order by charged_at, verification, id) as released_addresses
    from usage
  ), unique_charges as (
    select max(u.charged_at) as charged_at
    from usage u cross join lateral unnest(u.envelope) as e(address)
    where e.address is not null and not (e.address = any(p_addresses))
    group by e.address
    union all
    select charged_at from usage where verification and envelope[1] is null
  ), limits as (
    select count(*) + 1 - messages as excess_messages,
      coalesce(sum(cardinality(envelope)), 0) + cardinality(p_addresses) - addresses as excess_addresses,
      (select count(*) from unique_charges) + cardinality(p_addresses) - recipients as excess_unique
    from usage
  ), unique_releases as (
    select charged_at, row_number() over (order by charged_at) as released from unique_charges
  )
  select greatest(
    (select min(charged_at) from releases where excess_messages > 0 and released_messages >= excess_messages),
    (select min(charged_at) from releases where excess_addresses > 0 and released_addresses >= excess_addresses),
    (select min(charged_at) from unique_releases where excess_unique > 0 and released >= excess_unique)
  ) + interval '24 hours' into next_check
  from limits;
  return next_check;
end;
$$;

create or replace function private.delivery_authorize(p_message uuid, p_claim uuid, p_live_approval uuid default null, p_sender_version text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  execution private.delivery_executions;
  wait_until timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('delivery-lifecycle', 0));
  select x.* into execution from private.delivery_messages m
  join private.delivery_executions x on x.id = m.execution_id
  where m.id = p_message and m.state = 'processing' and m.claim_id = p_claim and x.execution_environment = 'development'
    and x.finished_at is null and x.disposition = 'ready' and x.holds_mailbox
    and not exists (select 1 from private.gmail_mailboxes b
      where b.id = x.mailbox_id and b.provider_wait_until > clock_timestamp())
    and (m.retry_at is null or m.retry_at <= clock_timestamp())
    and (x.quota_wait_until is null or x.quota_wait_until <= clock_timestamp())
    and m.deadline > clock_timestamp() for update of m;
  if not found or execution.live_approval_id is distinct from p_live_approval then return false; end if;
  perform 1 from public.gmail_connections where id = execution.connection_id
    and user_id = execution.user_id and mailbox_id = execution.mailbox_id
    and disconnected_at is null and authorization_status = 'connected'
    and (p_live_approval is null or authorization_changed_at = p_sender_version::timestamptz) for share;
  if not found then
    update private.delivery_messages set state = 'pending', deadline = null, claim_id = null
    where id = p_message;
    update private.delivery_executions set disposition = 'reconnect'
      where id = execution.id;
    return false;
  end if;
  perform 1 from private.gmail_mailboxes where id = execution.mailbox_id for update;
  if exists (select 1 from private.gmail_mailboxes where id = execution.mailbox_id
    and provider_wait_until > clock_timestamp())
  then
    update private.delivery_messages set state = 'pending', claim_id = null, deadline = null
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

  if execution.first_authorized_at is null and execution.initial_deadline < clock_timestamp() then
    update private.delivery_executions set disposition = 'missed', holds_mailbox = false
      where id = execution.id;
    update private.delivery_messages set state = 'pending', claim_id = null, deadline = null
      where id = p_message;
    return false;
  end if;
  update private.delivery_executions set quota_wait_until = null,
    first_authorized_at = coalesce(first_authorized_at, clock_timestamp())
    where id = execution.id;
  insert into private.delivery_attempts (message_id, live_approval_id)
    values (p_message, execution.live_approval_id);
  update private.delivery_messages set state = 'submitting', retry_at = null,
    deadline = clock_timestamp() + interval '1 minute' where id = p_message;
  return true;
end;
$$;

create or replace function private.delivery_claim(p_message uuid)
returns table (claim uuid, campaign uuid, recipient uuid, owner_id uuid, sender uuid,
  purpose text, evidence text, test_addresses text[], attachment_ids uuid[], live_approval_id uuid)
language sql security definer set search_path = '' as $$
  update private.delivery_messages m set state = 'processing', claim_id = gen_random_uuid(),
    deadline = clock_timestamp() + interval '2 minutes'
  from private.delivery_executions x where m.id = p_message and m.state = 'pending' and x.eligible_at <= clock_timestamp()
    and (x.quota_wait_until is null or x.quota_wait_until <= clock_timestamp())
    and x.disposition = 'ready' and x.holds_mailbox
    and not exists (select 1 from private.gmail_mailboxes b
      where b.id = x.mailbox_id and b.provider_wait_until > clock_timestamp())
    and (m.retry_at is null or m.retry_at <= clock_timestamp())
    and x.id = m.execution_id and x.finished_at is null and x.execution_environment = 'development'
  returning m.claim_id, x.campaign_id, m.recipient_id, x.user_id, x.connection_id,
    x.purpose, x.test_evidence,
    array(select e.address from private.delivery_envelopes e where e.message_id = m.id and x.purpose = 'test'),
    x.test_attachment_ids, x.live_approval_id;
$$;

create or replace function private.delivery_publication_batch()
returns table (message_id uuid)
language plpgsql security definer set search_path = '' as $$
declare candidate record;
begin
  perform pg_advisory_xact_lock(hashtextextended('delivery-lifecycle', 0));
  update private.delivery_executions x set disposition = 'reconnect'
    where x.finished_at is null and x.disposition = 'ready' and x.purpose = 'campaign'
      and x.eligible_at <= clock_timestamp() and not exists (
        select 1 from public.gmail_connections c where c.id = x.connection_id and c.user_id = x.user_id
          and c.mailbox_id = x.mailbox_id and c.disconnected_at is null and c.authorization_status = 'connected'
      );
  update private.delivery_executions set disposition = 'missed', holds_mailbox = false
    where finished_at is null and disposition = 'ready'
      and first_authorized_at is null and initial_deadline < clock_timestamp();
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

  update private.delivery_executions x set holds_mailbox = false
    where finished_at is null and holds_mailbox and not exists (
      select 1 from private.delivery_messages m where m.execution_id = x.id
        and (m.state = 'submitting' or (x.disposition = 'ready' and m.state in ('pending','processing')))
    );

  for candidate in
    select distinct on (x.mailbox_id) x.id, x.mailbox_id
    from private.delivery_executions x
    where x.disposition = 'ready' and x.finished_at is null and not x.holds_mailbox
      and x.eligible_at <= clock_timestamp()
      and exists (select 1 from private.delivery_messages m where m.execution_id = x.id and m.state in ('pending','processing'))
      and not exists (select 1 from private.delivery_executions active
        where active.mailbox_id = x.mailbox_id and active.finished_at is null and active.holds_mailbox)
    order by x.mailbox_id, (x.quota_wait_until is not null) desc, x.eligible_at, x.acceptance_order, x.id
    limit 50
  loop
    perform 1 from private.gmail_mailboxes where id = candidate.mailbox_id for update skip locked;
    if found and not exists (select 1 from private.delivery_executions active
      where active.mailbox_id = candidate.mailbox_id and active.finished_at is null and active.holds_mailbox)
      and not exists (select 1 from private.gmail_verification_attempts
        where mailbox_id = candidate.mailbox_id and outcome = 'uncertain'
          and attempted_at > clock_timestamp() - interval '1 minute')
    then
      update private.delivery_executions set holds_mailbox = true where id = candidate.id;
    end if;
  end loop;

  return query with due as (
    select m.id from private.delivery_messages m
    join private.delivery_executions x on x.id = m.execution_id
    where m.state = 'pending' and m.publication_due <= clock_timestamp()
      and x.finished_at is null and x.disposition = 'ready' and x.holds_mailbox
    and not exists (select 1 from private.gmail_mailboxes b
      where b.id = x.mailbox_id and b.provider_wait_until > clock_timestamp())
    and (m.retry_at is null or m.retry_at <= clock_timestamp())
      and (x.quota_wait_until is null or x.quota_wait_until <= clock_timestamp())
    order by m.publication_due, m.id limit 50 for update of m skip locked
  )
  update private.delivery_messages m set publication_due = clock_timestamp() + interval '30 seconds'
    from due where due.id = m.id returning m.id;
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
    where mailbox_id = target.mailbox_id and finished_at is null and holds_mailbox)
    or exists (select 1 from private.gmail_mailboxes where id = target.mailbox_id
      and provider_wait_until > clock_timestamp()) then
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
create function private.change_delivery_lifecycle(p_campaign uuid, p_action text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
  execution private.delivery_executions;
begin
  perform pg_advisory_xact_lock(hashtextextended('delivery-lifecycle', 0));
  select * into execution from private.delivery_executions
    where campaign_id = p_campaign and user_id = owner_id and purpose = 'campaign'
      and disposition <> 'withdrawn' for update;
  if not found then return false; end if;

  if p_action = 'archive' and execution.finished_at is not null then
    update private.delivery_executions set archived_at = coalesce(archived_at, clock_timestamp())
      where id = execution.id;
    return true;
  end if;
  if execution.finished_at is not null or execution.disposition = 'cancelled' then return false; end if;
  if p_action = 'resume' and execution.disposition in ('paused','reconnect') then
    if not exists (select 1 from public.gmail_connections where id = execution.connection_id
      and user_id = owner_id and mailbox_id = execution.mailbox_id and disconnected_at is null
      and authorization_status = 'connected') or exists (
        select 1 from public.account_controls where user_id = owner_id and suspended_at is not null
      ) then return false; end if;
    if exists (select 1 from private.delivery_messages where execution_id = execution.id and state = 'submitting')
      then return false; end if;
    update private.delivery_executions set disposition = 'ready' where id = execution.id;
    return true;
  end if;
  if p_action = 'draft' and execution.scheduled_zone is not null and execution.first_authorized_at is null then
    update private.delivery_executions set disposition = 'withdrawn', holds_mailbox = false,
      finished_at = clock_timestamp() where id = execution.id;
    update private.delivery_messages set state = 'cancelled', claim_id = null, deadline = null
      where execution_id = execution.id and state in ('pending','processing');
    update public.campaigns set status = 'DRAFT', scheduled_at = null, started_at = null
      where id = p_campaign and user_id = owner_id;
    return true;
  end if;
  if p_action = 'pause' and execution.disposition = 'ready' then
    update private.delivery_executions set disposition = 'paused' where id = execution.id;
    update private.delivery_messages set state = 'pending', claim_id = null, deadline = null,
      publication_due = clock_timestamp() where execution_id = execution.id and state = 'processing';
    return true;
  end if;
  if p_action = 'cancel' then
    update private.delivery_executions set disposition = 'cancelled' where id = execution.id;
    update private.delivery_messages set state = 'cancelled', claim_id = null, deadline = null
      where execution_id = execution.id and state in ('pending','processing');
    return true;
  end if;
  return false;
end;
$$;
revoke all on function private.change_delivery_lifecycle(uuid,text)
  from public, anon, authenticated, service_role, bulkmailer_gmail_writer;
grant execute on function private.change_delivery_lifecycle(uuid,text) to bulkmailer_app;

create function private.delivery_lifecycle(p_campaign uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'state', x.disposition,
    'eligibleAt', x.eligible_at,
    'timeZone', x.scheduled_zone,
    'firstAuthorizedAt', x.first_authorized_at,
    'quotaWaitUntil', x.quota_wait_until,
    'providerWaitUntil', b.provider_wait_until,
    'archivedAt', x.archived_at,
    'stopping', x.disposition <> 'ready' and exists (
      select 1 from private.delivery_messages m where m.execution_id = x.id and m.state = 'submitting'
    )
  )
  from private.delivery_executions x join private.gmail_mailboxes b on b.id = x.mailbox_id
  where x.campaign_id = p_campaign and x.purpose = 'campaign' and x.disposition <> 'withdrawn'
    and x.user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
revoke all on function private.delivery_lifecycle(uuid)
  from public, anon, authenticated, service_role, bulkmailer_gmail_writer;
grant execute on function private.delivery_lifecycle(uuid) to bulkmailer_app;

create or replace function private.delivery_progress(p_campaign uuid, p_query text, p_after integer)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'mode', case when x.live_approval_id is null then 'synthetic' else 'controlled' end,
    'state', case when x.finished_at is null then 'active' else 'finished' end,
    'lifecycle', private.delivery_lifecycle(p_campaign),
    'counts', (select jsonb_object_agg(state, total) from (
      select case when state = 'pending' and retry_at > statement_timestamp() then 'retry_wait' else state end as state,
        count(*) as total from private.delivery_messages
      where execution_id = x.id group by 1
    ) totals),
    'rows', coalesce((select jsonb_agg(delivery_row order by delivery_row.position) from (
      select r.row_index as position, e.address,
        case when m.state = 'pending' and m.retry_at > statement_timestamp()
          then 'retry_wait' else m.state end as state
      from private.delivery_messages m
      join private.delivery_envelopes e on e.message_id = m.id and e.kind = 'to'
      join public.campaign_recipients r on r.id = m.recipient_id
      where m.execution_id = x.id and r.row_index > p_after
        and strpos(e.address, lower(p_query)) > 0
      order by r.row_index limit 50
    ) delivery_row), '[]'::jsonb)
  ) from private.delivery_executions x where x.campaign_id = p_campaign and x.purpose = 'campaign' and x.disposition <> 'withdrawn'
    and x.user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    and x.execution_environment = 'development';
$$;

create function private.defer_delivery_retry(p_message uuid, p_claim uuid,
  p_attempt_limit integer, p_first_delay integer, p_second_delay integer, p_provider_until timestamptz)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  attempt private.delivery_attempts;
  mailbox uuid;
  attempt_number integer;
  next_retry timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('delivery-lifecycle', 0));
  select x.mailbox_id into mailbox from private.delivery_messages m
  join private.delivery_executions x on x.id = m.execution_id
  where m.id = p_message and m.claim_id = p_claim and m.state = 'submitting'
    and m.deadline > clock_timestamp() and x.disposition in ('ready','paused')
    and x.live_approval_id is null for update of m;
  if not found then return false; end if;
  select * into attempt from private.delivery_attempts where message_id = p_message and outcome is null;
  if not found then return false; end if;
  if p_provider_until > clock_timestamp() then
    update private.gmail_mailboxes set provider_wait_until = greatest(provider_wait_until,p_provider_until)
      where id = mailbox;
  end if;
  select count(*) + 1 into attempt_number from private.delivery_retry_history where message_id = p_message;
  if p_attempt_limit not between 1 and 3 or attempt_number >= p_attempt_limit
    or p_first_delay not between 1 and 3600 or p_second_delay not between 1 and 86400
  then return false; end if;

  next_retry := greatest(p_provider_until, clock_timestamp() + make_interval(
    secs => case when attempt_number = 1 then p_first_delay else p_second_delay end));
  insert into private.delivery_retry_history values
    (p_message, attempt_number, attempt.authorized_at, clock_timestamp(), next_retry);
  delete from private.delivery_attempts where message_id = p_message;
  update private.delivery_messages set state = 'pending', claim_id = null, deadline = null,
    retry_at = next_retry, publication_due = next_retry where id = p_message;
  return true;
end;
$$;
revoke all on function private.defer_delivery_retry(uuid,uuid,integer,integer,integer,timestamptz)
  from public, anon, authenticated, service_role, bulkmailer_app;
grant execute on function private.defer_delivery_retry(uuid,uuid,integer,integer,integer,timestamptz)
  to bulkmailer_gmail_writer;

create function private.delivery_preparation_blocked(p_message uuid, p_claim uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare execution private.delivery_executions;
begin
  perform pg_advisory_xact_lock(hashtextextended('delivery-lifecycle', 0));
  select x.* into execution from private.delivery_messages m
  join private.delivery_executions x on x.id = m.execution_id
  where m.id = p_message and m.claim_id = p_claim and m.state = 'processing'
    and m.deadline > clock_timestamp() for update of m;
  if not found then return false; end if;
  if execution.purpose = 'campaign' and
    (execution.disposition <> 'ready' or not exists (
      select 1 from public.gmail_connections c where c.id = execution.connection_id
        and c.user_id = execution.user_id and c.mailbox_id = execution.mailbox_id
        and c.disconnected_at is null and c.authorization_status = 'connected'
    )) then
    update private.delivery_executions set disposition = 'reconnect'
      where id = execution.id and disposition = 'ready';
    update private.delivery_messages set
      state = case when execution.disposition = 'cancelled' then 'cancelled' else 'pending' end,
      claim_id = null, deadline = null
      where id = p_message;
    return true;
  end if;
  return private.delivery_finish(p_message,p_claim,'blocked',null);
end;
$$;
revoke all on function private.delivery_preparation_blocked(uuid,uuid)
  from public, anon, authenticated, service_role, bulkmailer_app;
grant execute on function private.delivery_preparation_blocked(uuid,uuid) to bulkmailer_gmail_writer;

create or replace function private.delivery_gmail_reconnect(p_message uuid, p_claim uuid, p_version text)
returns void language sql security definer set search_path = '' as $$
  with changed as (
  update public.gmail_connections c set authorization_status = 'reconnect_required',
    authorization_changed_at = clock_timestamp()
  from private.delivery_messages m join private.delivery_executions x on x.id = m.execution_id
  where m.id = p_message and m.claim_id = p_claim and m.state in ('processing','submitting')
    and m.deadline > clock_timestamp() and x.live_approval_id is not null
    and c.id = x.connection_id and c.user_id = x.user_id and c.mailbox_id = x.mailbox_id
    and c.disconnected_at is null and c.authorization_status = 'connected'
    and c.authorization_changed_at = p_version::timestamptz
  returning c.id
  )
  update private.delivery_executions x set disposition = 'reconnect'
  from changed where x.connection_id = changed.id and x.disposition = 'ready' and x.purpose = 'campaign'
    and x.finished_at is null;
$$;

create or replace function public.claim_expired_attachment() returns table(id uuid, object_key text)
language sql security definer set search_path='' as $$
  update public.campaign_attachments a set state='deleting'
  where a.id=(
    select candidate.id from public.campaign_attachments candidate
    join public.campaigns c on c.id=candidate.campaign_id
    where not exists (select 1 from private.delivery_executions x
      where x.campaign_id = c.id and x.finished_at is null
        and (x.purpose = 'campaign' or candidate.id = any(x.test_attachment_ids)))
    and ((
      c.status='DRAFT' and c.scheduled_at is null and candidate.state in ('pending','deleting')
      and candidate.cleanup_after <= now()
    ) or (
      c.status in ('COMPLETED','FAILED') and c.finished_at <= now()-make_interval(days=>candidate.retention_days)
      and candidate.state in ('pending','ready','deleting')
    )
    )
    order by candidate.created_at,candidate.id
    limit 1 for update of c,candidate skip locked
  )
  returning a.id,a.storage_path
$$;

commit;
