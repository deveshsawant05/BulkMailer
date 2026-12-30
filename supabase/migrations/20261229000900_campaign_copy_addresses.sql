grant update (cc, bcc) on public.campaign_recipients to bulkmailer_app;

alter table public.campaign_recipients
  drop constraint campaign_recipient_included_identity,
  drop column included_identity;
