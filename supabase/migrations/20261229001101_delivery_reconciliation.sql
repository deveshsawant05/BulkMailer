begin;

create table private.delivery_reconciliation_audit (
  message_id uuid primary key,
  operator_role name not null,
  reconciled_at timestamptz not null,
  outcome text not null check (outcome in ('accepted', 'failed')),
  evidence_reference text not null check (length(btrim(evidence_reference)) between 12 and 512)
);
alter table private.delivery_reconciliation_audit enable row level security;
revoke all on private.delivery_reconciliation_audit
  from public, anon, authenticated, service_role, bulkmailer_app, bulkmailer_gmail_writer;

-- Invoker rights require access to the underlying private tables. The
-- ordinary runtime roles cannot establish or overwrite a provider result.
create function private.reconcile_delivery(
  p_message uuid, p_outcome text, p_provider_id text, p_evidence_reference text
) returns boolean
language plpgsql set search_path = '' as $$
begin
  if p_outcome is null or p_outcome not in ('accepted', 'failed')
    or (p_outcome = 'accepted' and coalesce(length(btrim(p_provider_id)), 0) not between 1 and 512)
    or (p_outcome = 'failed' and p_provider_id is not null)
    or coalesce(length(btrim(p_evidence_reference)), 0) not between 12 and 512
  then
    raise exception 'Provider evidence reference and confirmed outcome required' using errcode = '22023';
  end if;

  perform 1 from private.delivery_messages where id = p_message and state = 'uncertain' for update;
  if not found then return false; end if;

  update private.delivery_attempts set outcome = p_outcome, provider_message_id = p_provider_id
    where message_id = p_message and outcome = 'uncertain';
  if not found then
    raise exception 'Missing uncertain submission attempt' using errcode = '55000';
  end if;

  update private.delivery_messages set state = p_outcome where id = p_message;
  insert into private.delivery_reconciliation_audit
    (message_id, operator_role, reconciled_at, outcome, evidence_reference)
    values (p_message, session_user, clock_timestamp(), p_outcome, btrim(p_evidence_reference));
  return true;
end;
$$;

revoke all on function private.reconcile_delivery(uuid,text,text,text)
  from public, anon, authenticated, service_role, bulkmailer_app, bulkmailer_gmail_writer;
commit;
