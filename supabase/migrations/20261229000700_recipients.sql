begin;

do $$
declare
  relation regclass;
begin
  foreach relation in array array[
    'public.contacts'::regclass, 'public.contact_fields', 'public.contact_field_values',
    'public.contact_tags', 'public.contact_tag_members', 'public.recipient_lists',
    'public.recipient_list_members'
  ]
  loop
    execute format('revoke all on %s from public, anon, authenticated, service_role', relation);
    execute format('grant select, insert, delete on %s to bulkmailer_app', relation);
    execute format(
      'create policy recipient_owner on %s for all to bulkmailer_app using
      (user_id = nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid)
      with check (user_id = nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid)',
      relation
    );
  end loop;
end
$$;

grant update (email) on public.contacts to bulkmailer_app;
grant update (field_key, label) on public.contact_fields to bulkmailer_app;
grant update (value) on public.contact_field_values to bulkmailer_app;
grant update (label) on public.contact_tags to bulkmailer_app;
grant update (name) on public.recipient_lists to bulkmailer_app;

alter table public.campaigns
  add column recipient_revision integer not null default 0,
  add column recipient_mappings jsonb not null default '{}'::jsonb
    check (jsonb_typeof(recipient_mappings) = 'object');
grant update (recipient_revision, recipient_mappings) on public.campaigns to bulkmailer_app;
grant update (row_index, recipient_email, variables, included) on public.campaign_recipients
  to bulkmailer_app;

-- Keep stable row IDs and allow excluded duplicates in the draft review.
alter table public.campaign_recipients
  drop constraint campaign_recipients_campaign_id_recipient_email_key,
  drop constraint campaign_recipients_campaign_id_row_index_key,
  add constraint campaign_recipient_row_order unique (campaign_id, row_index)
    deferrable initially deferred,
  add column included_identity text generated always as (
    case when included then lower(btrim(recipient_email)) end
  ) stored,
  add constraint campaign_recipient_included_identity unique (campaign_id, included_identity)
    deferrable initially deferred;

-- Existing permissive ownership policy still applies on reads and writes.
create policy campaign_draft_delete on public.campaigns as restrictive
  for delete to bulkmailer_app using (status = 'DRAFT');
create policy recipient_draft_insert on public.campaign_recipients as restrictive
  for insert to bulkmailer_app with check (exists (
    select 1 from public.campaigns where id = campaign_id and status = 'DRAFT'
  ));
create policy recipient_draft_update on public.campaign_recipients as restrictive
  for update to bulkmailer_app using (exists (
    select 1 from public.campaigns where id = campaign_id and status = 'DRAFT'
  )) with check (exists (
    select 1 from public.campaigns where id = campaign_id and status = 'DRAFT'
  ));
create policy recipient_draft_delete on public.campaign_recipients as restrictive
  for delete to bulkmailer_app using (exists (
    select 1 from public.campaigns where id = campaign_id and status = 'DRAFT'
  ));

commit;
