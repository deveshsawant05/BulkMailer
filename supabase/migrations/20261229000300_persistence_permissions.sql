begin;

create role bulkmailer_app nologin;
create role bulkmailer_gmail_writer nologin;

revoke all on table public.templates, public.gmail_connections, public.campaigns,
  public.campaign_recipients, public.campaign_attachments
from public, anon, authenticated, service_role;
revoke all on function public.create_campaign_draft(text, text, uuid, uuid, text, text, text[])
from public, anon, authenticated, service_role;
revoke all on function public.set_updated_at() from public, anon, authenticated, service_role;

grant usage on schema public, auth to bulkmailer_app;
grant execute on function auth.uid() to bulkmailer_app;
grant select on public.account_controls, public.gmail_connections to bulkmailer_app;
create policy account_controls_read on public.account_controls
  for select to bulkmailer_app using (user_id = auth.uid());
grant select, insert, delete on public.templates to bulkmailer_app;
grant update (name, description, subject_template, body_template)
  on public.templates to bulkmailer_app;
grant select, delete on public.campaigns to bulkmailer_app;
grant insert (user_id, name, description, template_id, gmail_connection_id,
  subject_template, body_template, recipient_count) on public.campaigns to bulkmailer_app;
grant update (name, description, template_id, gmail_connection_id, subject_template,
  body_template, recipient_count) on public.campaigns to bulkmailer_app;
grant select, insert, delete on public.campaign_recipients to bulkmailer_app;
grant execute on function public.create_campaign_draft(text, text, uuid, uuid, text, text, text[])
to bulkmailer_app;

create function private.save_gmail_connection(
  owner_id uuid,
  sender_email text,
  access_ciphertext text,
  refresh_ciphertext text,
  expires_at timestamptz,
  granted_scope text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved_id uuid;
begin
  if exists (select 1 from public.account_controls
             where user_id = owner_id and suspended_at is not null) then
    raise exception 'Account suspended' using errcode = '42501';
  end if;

  insert into public.gmail_connections (user_id, gmail_email)
  values (owner_id, sender_email)
  on conflict (user_id) do update
    set gmail_email = excluded.gmail_email, disconnected_at = null
  returning id into saved_id;

  insert into private.gmail_credentials
    (connection_id, encrypted_access_token, encrypted_refresh_token, token_expires_at, scope)
  values (saved_id, access_ciphertext, refresh_ciphertext, expires_at, granted_scope)
  on conflict (connection_id) do update
    set encrypted_access_token = excluded.encrypted_access_token,
        encrypted_refresh_token = excluded.encrypted_refresh_token,
        token_expires_at = excluded.token_expires_at,
        scope = excluded.scope;
end;
$$;

revoke all on function private.save_gmail_connection(uuid, text, text, text, timestamptz, text)
from public, anon, authenticated, service_role;
grant usage on schema private to bulkmailer_gmail_writer;
grant execute on function private.save_gmail_connection(uuid, text, text, text, timestamptz, text)
to bulkmailer_gmail_writer;

commit;
