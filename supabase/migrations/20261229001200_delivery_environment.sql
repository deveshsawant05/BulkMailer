begin;

alter table private.delivery_executions
  drop constraint delivery_executions_execution_environment_check,
  add constraint delivery_executions_execution_environment_check
    check (execution_environment in ('development', 'deployed')),
  add constraint delivery_deployed_synthetic_only
    check (execution_environment = 'development' or live_approval_id is null),
  alter column execution_environment set default coalesce(nullif(current_setting('bulkmailer.delivery_environment', true), ''), 'development');

create function private.preserve_delivery_execution_binding()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.execution_environment is distinct from old.execution_environment
    or new.live_approval_id is distinct from old.live_approval_id then
    raise exception 'Delivery execution authorization is immutable';
  end if;
  return new;
end;
$$;

create trigger preserve_delivery_execution_binding
before update of execution_environment, live_approval_id on private.delivery_executions
for each row execute function private.preserve_delivery_execution_binding();

create or replace function private.delivery_authorize(p_message uuid, p_claim uuid, p_live_approval uuid default null, p_sender_version text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  execution private.delivery_executions;
  wait_until timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('delivery-lifecycle', 0));
  select x.* into execution from private.delivery_messages m
  join private.delivery_executions x on x.id = m.execution_id
  where m.id = p_message and m.state = 'processing' and m.claim_id = p_claim and x.execution_environment = coalesce(nullif(current_setting('bulkmailer.delivery_environment', true), ''), 'development')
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
    and x.id = m.execution_id and x.finished_at is null and x.execution_environment = coalesce(nullif(current_setting('bulkmailer.delivery_environment', true), ''), 'development')
  returning m.claim_id, x.campaign_id, m.recipient_id, x.user_id, x.connection_id,
    x.purpose, x.test_evidence,
    array(select e.address from private.delivery_envelopes e where e.message_id = m.id and x.purpose = 'test'),
    x.test_attachment_ids, x.live_approval_id;
$$;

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
    and x.execution_environment = coalesce(nullif(current_setting('bulkmailer.delivery_environment', true), ''), 'development');
$$;

create or replace function private.delivery_test_progress(p_campaign uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('state', m.state, 'address', e.address)
  from private.delivery_executions x join private.delivery_messages m on m.execution_id = x.id
  join private.delivery_envelopes e on e.message_id = m.id and e.kind = 'to'
  where x.campaign_id = p_campaign and x.purpose = 'test'
    and x.user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    and x.execution_environment = coalesce(nullif(current_setting('bulkmailer.delivery_environment', true), ''), 'development') order by x.started_at desc limit 1;
$$;

create or replace function private.delivery_publication_batch()
returns table (message_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
  candidate record;
  environment text := coalesce(nullif(current_setting('bulkmailer.delivery_environment', true), ''), 'development');
begin
  perform pg_advisory_xact_lock(hashtextextended('delivery-lifecycle', 0));
  update private.delivery_executions x set disposition = 'reconnect'
    where x.execution_environment = environment and x.finished_at is null and x.disposition = 'ready' and x.purpose = 'campaign'
      and x.eligible_at <= clock_timestamp() and not exists (
        select 1 from public.gmail_connections c where c.id = x.connection_id and c.user_id = x.user_id
          and c.mailbox_id = x.mailbox_id and c.disconnected_at is null and c.authorization_status = 'connected'
      );
  update private.delivery_executions set disposition = 'missed', holds_mailbox = false
    where execution_environment = environment and finished_at is null and disposition = 'ready'
      and first_authorized_at is null and initial_deadline < clock_timestamp();
  with expired as (
    select id, state from private.delivery_messages
    where exists (select 1 from private.delivery_executions x
      where x.id = execution_id and x.execution_environment = environment)
      and state in ('processing','submitting') and deadline <= clock_timestamp()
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
    where execution_environment = environment and finished_at is null and not exists (
      select 1 from private.delivery_messages m where m.execution_id = x.id
        and m.state in ('pending','processing','submitting','uncertain')
    ) returning x.campaign_id, x.finished_at, x.purpose
  )
  update public.campaigns c set status = 'COMPLETED', finished_at = f.finished_at
    from finished f where c.id = f.campaign_id and f.purpose = 'campaign';

  update private.delivery_executions x set holds_mailbox = false
    where execution_environment = environment and finished_at is null and holds_mailbox and not exists (
      select 1 from private.delivery_messages m where m.execution_id = x.id
        and (m.state = 'submitting' or (x.disposition = 'ready' and m.state in ('pending','processing')))
    );

  for candidate in
    select distinct on (x.mailbox_id) x.id, x.mailbox_id
    from private.delivery_executions x
    where x.execution_environment = environment and x.disposition = 'ready' and x.finished_at is null and not x.holds_mailbox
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
    where x.execution_environment = environment and m.state = 'pending' and m.publication_due <= clock_timestamp()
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

commit;
