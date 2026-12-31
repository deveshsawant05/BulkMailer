begin;

create function private.delivery_mailbox_capacity(p_sender uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with mailbox as (
    select c.mailbox_id, coalesce(p.message_limit, 500) as ceiling
    from public.gmail_connections c
    left join private.gmail_mailbox_quota_policies p on p.mailbox_id = c.mailbox_id
    where c.id = p_sender and c.user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  ), usage as (
    select a.outcome is null as reserved
    from mailbox b join private.delivery_executions x on x.mailbox_id = b.mailbox_id
    join private.delivery_messages m on m.execution_id = x.id
    join private.delivery_attempts a on a.message_id = m.id
    where a.outcome is distinct from 'failed'
      and coalesce(a.finished_at, a.authorized_at + interval '1 minute') > statement_timestamp() - interval '24 hours'
    union all
    select v.outcome = 'uncertain' and v.attempted_at > statement_timestamp() - interval '1 minute'
    from mailbox b join private.gmail_verification_attempts v on v.mailbox_id = b.mailbox_id
    where v.outcome <> 'rejected' and v.attempted_at > statement_timestamp() - interval '24 hours 1 minute'
  )
  select jsonb_build_object('limit', ceiling,
    'recorded', (select count(*) from usage where not reserved),
    'reserved', (select count(*) from usage where reserved),
    'remaining', greatest(0, ceiling - (select count(*) from usage)))
  from mailbox;
$$;
revoke all on function private.delivery_mailbox_capacity(uuid)
  from public, anon, authenticated, service_role, bulkmailer_gmail_writer;
grant execute on function private.delivery_mailbox_capacity(uuid) to bulkmailer_app;

create function private.recover_delivery(p_campaign uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
  execution uuid;
  draft uuid;
  recipients uuid[];
begin
  select x.id into execution from private.delivery_executions x
    where x.campaign_id = p_campaign and x.user_id = owner_id and x.purpose = 'campaign'
      and x.disposition <> 'withdrawn' and (
        x.finished_at is not null or not exists (select 1 from private.delivery_messages m
          where m.execution_id = x.id and m.state in ('pending','processing','submitting'))
      );
  if not found then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('delivery-suppression:' || owner_id::text, 0));
  select array_agg(m.id) into recipients from private.delivery_messages m
    where m.execution_id = execution and m.state in ('failed','blocked','cancelled')
      and not exists (select 1 from private.delivery_envelopes e
        join public.recipient_suppressions s on s.user_id = owner_id and s.email = e.address
        where e.message_id = m.id);
  if recipients is null then return null; end if;

  insert into public.campaigns (
    user_id, name, description, template_id, gmail_connection_id, subject_template, body_template,
    source_template_name, variable_definitions, sender_display_name, recipient_count, common_replacements
  )
  select user_id, left(name, 1000) || ' (recovery)', description, template_id, gmail_connection_id,
    subject_template, body_template, source_template_name, variable_definitions, sender_display_name,
    cardinality(recipients), greatest(common_replacements, (select count(*)::int from public.campaign_attachments a
      where a.campaign_id = p_campaign and a.is_common and a.state <> 'legacy'))
  from public.campaigns where id = p_campaign and user_id = owner_id returning id into draft;

  insert into public.campaign_recipients
    (campaign_id, row_index, recipient_email, variables, included, cc, bcc, personalized_replacements)
  select draft, row_number() over (order by r.row_index) - 1, r.recipient_email, r.variables, true, r.cc, r.bcc,
    greatest(r.personalized_replacements, (select count(*)::int from public.campaign_recipient_attachments a
      where a.campaign_id = p_campaign and a.recipient_id = r.id))
  from private.delivery_messages m join public.campaign_recipients r on r.id = m.recipient_id
  where m.id = any(recipients);
  insert into public.image_references (image_id, campaign_id)
    select image_id, draft from public.image_references where campaign_id = p_campaign;
  return draft;
end;
$$;
revoke all on function private.recover_delivery(uuid)
  from public, anon, authenticated, service_role, bulkmailer_gmail_writer;
grant execute on function private.recover_delivery(uuid) to bulkmailer_app;

commit;
