begin;

alter table public.user_preferences add column delivery_email_notifications jsonb not null default '{}'
  check (jsonb_typeof(delivery_email_notifications) = 'object'
    and not jsonb_path_exists(delivery_email_notifications, '$.* ? (@.type() != "boolean")'));
grant select (delivery_email_notifications), insert (delivery_email_notifications),
  update (delivery_email_notifications) on public.user_preferences to bulkmailer_app;

create table private.delivery_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  campaign_id uuid not null,
  subject_id uuid not null,
  category text not null,
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz,
  email_intent text not null check (email_intent in ('disabled','pending_infrastructure')),
  unique (subject_id, category)
);
create index delivery_notifications_owner on private.delivery_notifications (user_id, created_at desc, id desc);
alter table private.delivery_notifications enable row level security;
revoke all on private.delivery_notifications
  from public, anon, authenticated, service_role, bulkmailer_app, bulkmailer_gmail_writer;

create function private.notify_delivery(p_execution uuid, p_category text, p_subject uuid default null)
returns void language sql security definer set search_path = '' as $$
  insert into private.delivery_notifications (user_id,campaign_id,subject_id,category,email_intent)
  select x.user_id,x.campaign_id,coalesce(p_subject,x.id),p_category,
    case when coalesce(p.delivery_email_notifications -> p_category = 'true',
      p_category in ('sender_reconnect','missed_start','uncertain_outcome'))
      then 'pending_infrastructure' else 'disabled' end
  from private.delivery_executions x left join public.user_preferences p on p.user_id = x.user_id
  where x.id = p_execution and x.purpose = 'campaign'
  on conflict (subject_id,category) do nothing;
$$;

create function private.notify_delivery_execution()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.disposition = 'missed' and old.disposition <> 'missed' then
    perform private.notify_delivery(new.id, 'missed_start');
  elsif new.disposition = 'reconnect' and old.disposition <> 'reconnect' then
    perform private.notify_delivery(new.id, 'sender_reconnect');
  end if;
  if new.quota_wait_until > clock_timestamp() + interval '15 minutes'
    and old.quota_wait_until is distinct from new.quota_wait_until then
    perform private.notify_delivery(new.id, 'quota_wait');
  end if;
  if new.finished_at is not null and old.finished_at is null and new.disposition <> 'withdrawn' then
    perform private.notify_delivery(new.id,
      case when new.disposition = 'cancelled' then 'campaign_cancelled' else 'campaign_finished' end);
  end if;
  return new;
end;
$$;
create trigger delivery_execution_notifications after update of disposition, quota_wait_until, finished_at
on private.delivery_executions for each row execute function private.notify_delivery_execution();

create function private.notify_delivery_message()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.state = 'uncertain' then
    perform private.notify_delivery(new.execution_id, 'uncertain_outcome');
  elsif new.state = 'failed' and 2 <= (
    select count(*) from private.delivery_messages where execution_id = new.execution_id and state = 'failed'
  ) then
    perform private.notify_delivery(new.execution_id, 'repeated_failures');
  end if;
  return new;
end;
$$;
create trigger delivery_message_notifications after update of state on private.delivery_messages
for each row when (new.state is distinct from old.state and new.state in ('failed','uncertain'))
execute function private.notify_delivery_message();

create function private.maintain_delivery_notifications()
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from private.delivery_notifications where created_at < now() - interval '90 days';
  perform private.notify_delivery(x.id, 'attachment_expiry', x.id)
    from private.delivery_executions x join public.campaign_attachments a on a.campaign_id = x.campaign_id
    where x.purpose = 'campaign' and x.disposition <> 'withdrawn' and a.state = 'ready'
      and x.finished_at + make_interval(days => a.retention_days) > now()
      and x.finished_at + make_interval(days => a.retention_days) <= now() + interval '1 day'
      and not exists (select 1 from private.delivery_notifications n
        where n.subject_id = x.id and n.category = 'attachment_expiry')
    group by x.id limit 100;
end;
$$;

create function private.list_delivery_notifications()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'emailPreferences', coalesce((select delivery_email_notifications from public.user_preferences where user_id = owner.id), '{}'),
    'unread', (select count(*) from private.delivery_notifications n where n.user_id = owner.id
      and n.read_at is null and n.created_at >= now() - interval '90 days'),
    'items', coalesce((select jsonb_agg(items order by items."createdAt" desc, items.id desc) from (
      select n.id, n.category, n.campaign_id as "campaignId", n.created_at as "createdAt",
        n.read_at is not null as read, n.email_intent as "emailIntent"
      from private.delivery_notifications n where n.user_id = owner.id
        and n.created_at >= now() - interval '90 days'
      order by n.created_at desc, n.id desc limit 100
    ) items), '[]'::jsonb))
  from (select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid as id) owner;
$$;

create function private.read_delivery_notifications(p_id uuid, p_read boolean)
returns void language sql security definer set search_path = '' as $$
  update private.delivery_notifications set read_at = case when p_read then clock_timestamp() end
  where user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    and (p_id is null or id = p_id) and (read_at is null) = p_read;
$$;

revoke all on function private.notify_delivery(uuid,text,uuid), private.notify_delivery_execution(),
  private.notify_delivery_message(), private.maintain_delivery_notifications(),
  private.list_delivery_notifications(), private.read_delivery_notifications(uuid,boolean)
  from public, anon, authenticated, service_role, bulkmailer_app, bulkmailer_gmail_writer;
grant execute on function private.maintain_delivery_notifications() to bulkmailer_gmail_writer;
grant execute on function private.list_delivery_notifications(), private.read_delivery_notifications(uuid,boolean)
  to bulkmailer_app;

commit;
