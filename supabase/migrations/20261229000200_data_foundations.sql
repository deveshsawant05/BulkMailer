begin;

create schema private;
revoke all on schema private from public, anon, authenticated, service_role;

create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  first_name text,
  last_name text
);
insert into public.profiles (user_id, first_name, last_name)
select id,
       case when jsonb_typeof(raw_user_meta_data->'first_name') = 'string'
            then nullif(btrim(raw_user_meta_data->>'first_name'), '') end,
       case when jsonb_typeof(raw_user_meta_data->'last_name') = 'string'
            then nullif(btrim(raw_user_meta_data->>'last_name'), '') end
from auth.users;

create table public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  appearance text not null default 'system' check (appearance in ('light', 'dark', 'system')),
  timezone_override text,
  checklist_dismissed_at timestamptz
);
create table public.account_controls (
  user_id uuid primary key references auth.users(id) on delete cascade,
  suspended_at timestamptz,
  suspension_reason text,
  check ((suspended_at is null and suspension_reason is null) or
         (suspended_at is not null and nullif(btrim(suspension_reason), '') is not null))
);
create table private.admin_audit_events (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  action text not null check (btrim(action) <> ''),
  target_id uuid not null,
  reason text not null check (btrim(reason) <> ''),
  occurred_at timestamptz not null default now()
);

create table public.template_categories (
  slug text primary key,
  label text not null
);
insert into public.template_categories (slug, label) values
  ('professional-outreach', 'Professional outreach'),
  ('follow-ups', 'Follow-ups'),
  ('newsletters', 'Newsletters'),
  ('announcements', 'Announcements'),
  ('invitations', 'Invitations'),
  ('welcome-emails', 'Welcome emails');

alter table public.templates
  alter column user_id drop not null,
  add column category_slug text references public.template_categories(slug),
  add column editor_kind text not null default 'visual' check (editor_kind in ('standard', 'visual')),
  add column published_at timestamptz,
  add column retired_at timestamptz,
  add constraint templates_shared_lifecycle check (
    user_id is null or (published_at is null and retired_at is null)
  ),
  add unique (user_id, id);

create table public.template_favourites (
  user_id uuid not null,
  template_id uuid not null,
  primary key (user_id, template_id),
  foreign key (user_id, template_id) references public.templates(user_id, id) on delete cascade
);
create table public.template_variables (
  template_id uuid not null references public.templates(id) on delete cascade,
  variable_key text not null check (btrim(variable_key) <> ''),
  required boolean not null default true,
  fallback text,
  primary key (template_id, variable_key)
);
create table public.signatures (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (btrim(name) <> ''),
  body_html text not null
);

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null check (email <> '' and email = lower(btrim(email))),
  unique (user_id, email),
  unique (user_id, id)
);
create table public.contact_fields (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  field_key text not null check (btrim(field_key) <> ''),
  label text not null check (btrim(label) <> ''),
  unique (user_id, field_key),
  unique (user_id, id)
);
create table public.contact_field_values (
  user_id uuid not null,
  contact_id uuid not null,
  field_id uuid not null,
  value text not null,
  primary key (user_id, contact_id, field_id),
  foreign key (user_id, contact_id) references public.contacts(user_id, id) on delete cascade,
  foreign key (user_id, field_id) references public.contact_fields(user_id, id) on delete cascade
);
create index contact_field_values_field_idx on public.contact_field_values (user_id, field_id);
create table public.contact_tags (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (btrim(label) <> '' and label = btrim(label)),
  unique (user_id, id)
);
create unique index contact_tags_label_idx on public.contact_tags (user_id, lower(label));
create table public.contact_tag_members (
  user_id uuid not null,
  contact_id uuid not null,
  tag_id uuid not null,
  primary key (user_id, contact_id, tag_id),
  foreign key (user_id, contact_id) references public.contacts(user_id, id) on delete cascade,
  foreign key (user_id, tag_id) references public.contact_tags(user_id, id) on delete cascade
);
create index contact_tag_members_tag_idx on public.contact_tag_members (user_id, tag_id);
create table public.recipient_lists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (btrim(name) <> ''),
  unique (user_id, id)
);
create table public.recipient_list_members (
  user_id uuid not null,
  list_id uuid not null,
  contact_id uuid not null,
  primary key (user_id, list_id, contact_id),
  foreign key (user_id, list_id) references public.recipient_lists(user_id, id) on delete cascade,
  foreign key (user_id, contact_id) references public.contacts(user_id, id) on delete cascade
);
create index recipient_list_members_contact_idx on public.recipient_list_members (user_id, contact_id);

create table private.gmail_credentials (
  connection_id uuid primary key references public.gmail_connections(id) on delete cascade,
  encrypted_access_token text not null,
  encrypted_refresh_token text not null,
  token_expires_at timestamptz,
  scope text
);
insert into private.gmail_credentials
select id, encrypted_access_token, encrypted_refresh_token, token_expires_at, scope
from public.gmail_connections;
alter table public.gmail_connections
  drop column encrypted_access_token,
  drop column encrypted_refresh_token,
  drop column token_expires_at,
  drop column scope,
  add column display_name text,
  add column disconnected_at timestamptz,
  add unique (user_id, id);

alter table public.campaigns
  alter column gmail_connection_id drop not null,
  drop constraint campaigns_gmail_connection_id_fkey,
  drop constraint campaigns_template_id_fkey,
  add foreign key (user_id, gmail_connection_id)
    references public.gmail_connections(user_id, id) on delete set null (gmail_connection_id),
  add foreign key (user_id, template_id)
    references public.templates(user_id, id) on delete set null (template_id),
  add column variable_definitions jsonb not null default '[]'::jsonb
    check (jsonb_typeof(variable_definitions) = 'array');
create index campaigns_sender_idx on public.campaigns (user_id, gmail_connection_id);
create index campaigns_template_idx on public.campaigns (template_id);
create index campaigns_recent_idx on public.campaigns (user_id, updated_at desc, id);

alter table public.campaign_attachments
  add column is_common boolean not null default true,
  add unique (campaign_id, id),
  add constraint campaign_attachment_size_nonnegative check (file_size_bytes >= 0);
alter table public.campaign_recipients
  add column cc text[] not null default '{}',
  add column bcc text[] not null default '{}',
  add column included boolean not null default true,
  add unique (campaign_id, id),
  add constraint campaign_recipient_order_nonnegative check (row_index >= 0);
drop index public.idx_campaign_recipients_campaign;
drop index public.idx_campaign_recipients_email;
create table public.campaign_recipient_attachments (
  campaign_id uuid not null,
  recipient_id uuid not null,
  attachment_id uuid not null,
  primary key (campaign_id, recipient_id, attachment_id),
  foreign key (campaign_id, recipient_id)
    references public.campaign_recipients(campaign_id, id) on delete cascade,
  foreign key (campaign_id, attachment_id)
    references public.campaign_attachments(campaign_id, id) on delete cascade
);
create index campaign_recipient_attachments_file_idx
  on public.campaign_recipient_attachments (campaign_id, attachment_id);
insert into public.campaign_recipient_attachments (campaign_id, recipient_id, attachment_id)
select campaign_id, id, attachment_id from public.campaign_recipients where attachment_id is not null;
update public.campaign_attachments a set is_common = false
where exists (select 1 from public.campaign_recipient_attachments m
              where m.campaign_id = a.campaign_id and m.attachment_id = a.id);
alter table public.campaign_recipients drop column attachment_id;

-- No client privileges for schema-only foundations, including on projects with default API grants.
do $$
declare
  relation regclass;
begin
  foreach relation in array array[
    'public.profiles'::regclass, 'public.user_preferences', 'public.account_controls',
    'public.template_categories', 'public.template_favourites', 'public.template_variables',
    'public.signatures', 'public.contacts', 'public.contact_fields', 'public.contact_field_values',
    'public.contact_tags', 'public.contact_tag_members', 'public.recipient_lists',
    'public.recipient_list_members', 'public.campaign_recipient_attachments',
    'private.gmail_credentials', 'private.admin_audit_events'
  ]
  loop
    execute format('alter table %s enable row level security', relation);
    execute format('revoke all on table %s from public, anon, authenticated, service_role', relation);
  end loop;
end
$$;

alter policy campaigns_policy on public.campaigns with check (
  auth.uid() = user_id
  and (gmail_connection_id is null or exists (
    select 1 from public.gmail_connections as connection
    where connection.id = gmail_connection_id and connection.user_id = auth.uid()
  ))
  and (template_id is null or exists (
    select 1 from public.templates as template
    where template.id = template_id and template.user_id = auth.uid()
  ))
);

commit;
