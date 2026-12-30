begin;

alter table public.campaigns
  add column preparation_step integer not null default 0 check (preparation_step between 0 and 5),
  add column settings_revision integer not null default 0,
  add column common_replacements integer not null default 0 check (common_replacements >= 0),
  add column sender_display_name text check (length(sender_display_name) <= 100);

grant update (preparation_step, settings_revision, sender_display_name, common_replacements) on public.campaigns to bulkmailer_app;


alter table public.campaign_recipients
  add column personalized_replacements integer not null default 0 check (personalized_replacements >= 0);

revoke all on public.user_preferences from public, anon, authenticated, service_role;
grant select (user_id, checklist_dismissed_at),
      insert (user_id, checklist_dismissed_at),
      update (checklist_dismissed_at)
  on public.user_preferences to bulkmailer_app;
create policy checklist_owner on public.user_preferences to bulkmailer_app
using (user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid)
with check (user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid);

commit;
