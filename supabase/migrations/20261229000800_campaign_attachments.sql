begin;

alter table public.campaign_attachments
  drop constraint campaign_attachments_campaign_id_filename_key,
  add column relative_path text,
  add column retention_days smallint not null default 7 check (retention_days in (7,15,30,60)),
  add column state text not null default 'legacy'
    check (state in ('legacy','pending','ready','deleting','expired')),
  add column cleanup_after timestamptz,
  add column expired_at timestamptz,
  add constraint managed_attachment_storage check (
    state='legacy' or (
      storage_path ~ '^attachments/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and file_size_bytes is not null and file_size_bytes between 1 and 10000000
    )
  );

create index campaign_attachment_usage_idx on public.campaign_attachments(campaign_id, state);
create unique index campaign_attachment_storage_idx on public.campaign_attachments(storage_path)
  where state <> 'legacy';

revoke all on public.campaign_attachments, public.campaign_recipient_attachments
  from public, anon, authenticated, service_role;

drop policy if exists attachments_policy on public.campaign_attachments;
create policy attachment_owner on public.campaign_attachments for select to bulkmailer_app
  using (exists (select 1 from public.campaigns c where c.id=campaign_id and c.user_id=auth.uid()));
create policy attachment_draft_create on public.campaign_attachments for insert to bulkmailer_app
  with check (exists (select 1 from public.campaigns c where c.id=campaign_id and c.user_id=auth.uid() and c.status='DRAFT'));
create policy attachment_draft_update on public.campaign_attachments for update to bulkmailer_app
  using (exists (select 1 from public.campaigns c where c.id=campaign_id and c.user_id=auth.uid() and c.status='DRAFT'))
  with check (exists (select 1 from public.campaigns c where c.id=campaign_id and c.user_id=auth.uid() and c.status='DRAFT'));

create policy attachment_mapping_owner on public.campaign_recipient_attachments for select to bulkmailer_app
  using (exists (select 1 from public.campaigns c where c.id=campaign_id and c.user_id=auth.uid()));
create policy attachment_mapping_draft_insert on public.campaign_recipient_attachments for insert to bulkmailer_app
  with check (
    exists (select 1 from public.campaigns c where c.id=campaign_id and c.user_id=auth.uid() and c.status='DRAFT')
    and exists (select 1 from public.campaign_attachments a
      where a.id=attachment_id and a.campaign_id=campaign_recipient_attachments.campaign_id
      and a.state='ready' and not a.is_common)
  );
create policy attachment_mapping_draft_delete on public.campaign_recipient_attachments for delete to bulkmailer_app
  using (exists (select 1 from public.campaigns c where c.id=campaign_id and c.user_id=auth.uid() and c.status='DRAFT'));

grant select on public.campaign_attachments to bulkmailer_app;
grant insert (id,campaign_id,filename,relative_path,storage_path,mime_type,file_size_bytes,is_common,state,cleanup_after)
  on public.campaign_attachments to bulkmailer_app;
grant update (state,cleanup_after) on public.campaign_attachments to bulkmailer_app;
grant select,insert,delete on public.campaign_recipient_attachments to bulkmailer_app;

create function public.guard_attachment_campaign_delete() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists (select 1 from public.campaign_attachments
             where campaign_id=old.id and state in ('pending','ready','deleting')) then
    raise exception 'Campaign has stored attachments'
      using errcode='23514', constraint='guard_attachment_campaign_delete';
  end if;
  return old;
end
$$;
revoke all on function public.guard_attachment_campaign_delete() from public;
create trigger guard_attachment_campaign_delete before delete on public.campaigns
for each row execute function public.guard_attachment_campaign_delete();

create role bulkmailer_attachment_maintenance nologin;

create function public.claim_expired_attachment() returns table(id uuid, object_key text)
language sql security definer set search_path='' as $$
  update public.campaign_attachments a set state='deleting'
  where a.id=(
    select candidate.id from public.campaign_attachments candidate
    join public.campaigns c on c.id=candidate.campaign_id
    where (
      c.status='DRAFT' and c.scheduled_at is null and candidate.state in ('pending','deleting')
      and candidate.cleanup_after <= now()
    ) or (
      c.status in ('COMPLETED','FAILED') and c.finished_at <= now()-make_interval(days=>candidate.retention_days)
      and candidate.state in ('pending','ready','deleting')
    )
    order by candidate.created_at,candidate.id
    limit 1 for update of c,candidate skip locked
  )
  returning a.id,a.storage_path
$$;

create function public.finish_expired_attachment(file uuid) returns void
language sql security definer set search_path='' as $$
  update public.campaign_attachments set state='expired',expired_at=now(),cleanup_after=null
  where id=file and state='deleting'
$$;

revoke all on function public.claim_expired_attachment(),public.finish_expired_attachment(uuid)
  from public,anon,authenticated,service_role,bulkmailer_app;
grant execute on function public.claim_expired_attachment(),public.finish_expired_attachment(uuid)
  to bulkmailer_attachment_maintenance;

commit;
