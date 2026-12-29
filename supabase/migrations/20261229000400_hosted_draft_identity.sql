begin;

-- The hosted migration administrator cannot grant USAGE on the provider-owned
-- auth schema. Read the same transaction-local identity that Express sets and
-- that the existing RLS policies use through auth.uid().
create or replace function public.create_campaign_draft(
  campaign_name text,
  campaign_description text,
  selected_template_id uuid,
  sender_id uuid,
  subject text,
  body text,
  recipients text[]
)
returns public.campaigns
language plpgsql
set search_path = ''
as $$
declare
  draft public.campaigns;
begin
  insert into public.campaigns (
    user_id, name, description, template_id, gmail_connection_id,
    subject_template, body_template, recipient_count
  ) values (
    nullif(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid,
    campaign_name, campaign_description, selected_template_id, sender_id,
    subject, body, coalesce(cardinality(recipients), 0)
  ) returning * into draft;

  insert into public.campaign_recipients (campaign_id, row_index, recipient_email)
  select draft.id, (recipient.ordinality - 1)::integer, recipient.email
  from unnest(recipients) with ordinality as recipient(email, ordinality);

  return draft;
end;
$$;

commit;
