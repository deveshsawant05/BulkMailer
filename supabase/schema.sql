-- Apply once to a fresh Supabase project.
begin;

-- ==========================================
-- ENUMS
-- ==========================================

create type public.campaign_status as enum (
  'DRAFT',
  'QUEUED',
  'PROCESSING',
  'PAUSED',
  'COMPLETED',
  'FAILED'
);

-- ==========================================
-- TEMPLATES
-- ==========================================

create table public.templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  description text default '',
  subject_template text not null,
  body_template text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_templates_user_updated
on public.templates(user_id, updated_at desc);

-- ==========================================
-- GMAIL CONNECTIONS
-- ==========================================

create table public.gmail_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  gmail_email text not null,
  encrypted_access_token text not null,
  encrypted_refresh_token text not null,
  token_expires_at timestamptz,
  scope text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ==========================================
-- CAMPAIGNS
-- ==========================================

create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  template_id uuid references public.templates(id) on delete set null,
  gmail_connection_id uuid not null references public.gmail_connections(id) on delete cascade,
  name text not null,
  description text not null default '',
  subject_template text not null,
  body_template text not null,
  status public.campaign_status not null default 'DRAFT',
  recipient_count integer not null default 0,
  sent_count integer not null default 0,
  failed_count integer not null default 0,
  scheduled_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_campaigns_user_status
on public.campaigns(user_id, status, created_at desc);

-- ==========================================
-- CAMPAIGN ATTACHMENTS
-- ==========================================

create table public.campaign_attachments (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  filename text not null,
  storage_path text not null,
  mime_type text,
  file_size_bytes bigint,
  checksum text,
  created_at timestamptz not null default now(),
  unique(campaign_id, filename)
);

-- ==========================================
-- CAMPAIGN RECIPIENTS
-- ==========================================

create table public.campaign_recipients (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  row_index integer not null,
  recipient_email text not null,
  variables jsonb not null default '{}'::jsonb,
  attachment_id uuid references public.campaign_attachments(id) on delete set null,
  created_at timestamptz not null default now(),
  unique(campaign_id, row_index),
  unique(campaign_id, recipient_email)
);

create index idx_campaign_recipients_campaign
on public.campaign_recipients(campaign_id);

create index idx_campaign_recipients_email
on public.campaign_recipients(campaign_id, recipient_email);

-- ==========================================
-- UPDATED_AT FUNCTION
-- ==========================================

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger trg_templates_updated_at
before update on public.templates
for each row
execute function public.set_updated_at();

create trigger trg_gmail_connections_updated_at
before update on public.gmail_connections
for each row
execute function public.set_updated_at();

create trigger trg_campaigns_updated_at
before update on public.campaigns
for each row
execute function public.set_updated_at();

-- ==========================================
-- RLS
-- ==========================================

alter table public.templates enable row level security;
alter table public.gmail_connections enable row level security;
alter table public.campaigns enable row level security;
alter table public.campaign_attachments enable row level security;
alter table public.campaign_recipients enable row level security;

create policy "templates_policy"
on public.templates
for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

create policy "gmail_policy"
on public.gmail_connections
for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

create policy "campaigns_policy"
on public.campaigns
for all
using (auth.uid() = user_id)
with check (
  auth.uid() = user_id
  and exists (
    select 1 from public.gmail_connections as connection
    where connection.id = gmail_connection_id and connection.user_id = auth.uid()
  )
  and (
    template_id is null or exists (
      select 1 from public.templates as template
      where template.id = template_id and template.user_id = auth.uid()
    )
  )
);

create policy "attachments_policy"
on public.campaign_attachments
for all
using (
  exists (
    select 1 from public.campaigns c
    where c.id = campaign_id
    and c.user_id = auth.uid()
  )
)
with check (
  exists (
    select 1 from public.campaigns c
    where c.id = campaign_id
    and c.user_id = auth.uid()
  )
);

create policy "recipients_policy"
on public.campaign_recipients
for all
using (
  exists (
    select 1 from public.campaigns c
    where c.id = campaign_id
    and c.user_id = auth.uid()
  )
)
with check (
  exists (
    select 1 from public.campaigns c
    where c.id = campaign_id
    and c.user_id = auth.uid()
  )
);

-- Save a draft and its recipients in one transaction using the caller's RLS policies.
create function public.create_campaign_draft(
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
    auth.uid(), campaign_name, campaign_description, selected_template_id, sender_id,
    subject, body, coalesce(cardinality(recipients), 0)
  ) returning * into draft;

  insert into public.campaign_recipients (campaign_id, row_index, recipient_email)
  select draft.id, (recipient.ordinality - 1)::integer, recipient.email
  from unnest(recipients) with ordinality as recipient(email, ordinality);

  return draft;
end;
$$;

grant select, insert, update, delete on table
  public.templates,
  public.gmail_connections,
  public.campaigns,
  public.campaign_attachments,
  public.campaign_recipients
to authenticated;

revoke execute on function public.create_campaign_draft(text, text, uuid, uuid, text, text, text[]) from public, anon;
grant execute on function public.create_campaign_draft(text, text, uuid, uuid, text, text, text[]) to authenticated;

commit;
