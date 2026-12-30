begin;

create table private.gmail_mailboxes (
  id uuid primary key default gen_random_uuid(),
  issuer text not null check (issuer = 'https://accounts.google.com'),
  subject text not null,
  unique (issuer, subject)
);

alter table public.gmail_connections
  drop constraint gmail_connections_user_id_key,
  add column mailbox_id uuid references private.gmail_mailboxes(id),
  add constraint gmail_connections_display_name_check check (char_length(display_name) <= 100),
  add column authorization_status text not null default 'reconnect_required'
    check (authorization_status in ('verification_pending', 'connected', 'reconnect_required')),
  add column authorization_changed_at timestamptz not null default now(),
  add constraint gmail_connections_owner_mailbox_key unique (user_id, mailbox_id);

-- The application reads sender metadata without access to the shared mailbox key.
revoke select on public.gmail_connections from bulkmailer_app;
grant select (id, user_id, gmail_email, display_name, authorization_status, disconnected_at)
  on public.gmail_connections to bulkmailer_app;
grant update (display_name) on public.gmail_connections to bulkmailer_app;

alter table private.gmail_credentials
  alter column encrypted_access_token drop not null,
  add column oauth_client_id text;

create table private.gmail_oauth_attempts (
  state_digest text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  connection_id uuid,
  verifier_ciphertext text not null,
  nonce text not null,
  started_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  foreign key (user_id, connection_id) references public.gmail_connections(user_id, id)
    on delete cascade
);
create index gmail_oauth_attempts_expiry_idx on private.gmail_oauth_attempts (expires_at);
create index gmail_oauth_attempts_owner_idx on private.gmail_oauth_attempts (user_id);

create table private.gmail_verification_attempts (
  id uuid primary key default gen_random_uuid(),
  mailbox_id uuid not null references private.gmail_mailboxes(id),
  user_id uuid references auth.users(id) on delete set null,
  connection_id uuid references public.gmail_connections(id) on delete set null,
  authorization_changed_at timestamptz not null,
  attempted_at timestamptz not null default clock_timestamp(),
  outcome text not null default 'uncertain'
    check (outcome in ('uncertain', 'accepted', 'rejected')),
  message_count integer not null default 1 check (message_count = 1),
  address_count integer not null default 1 check (address_count = 1)
);
create index gmail_verify_mailbox_idx
  on private.gmail_verification_attempts (mailbox_id, attempted_at);
create index gmail_verify_owner_idx
  on private.gmail_verification_attempts (user_id, attempted_at);

alter table private.gmail_mailboxes enable row level security;
alter table private.gmail_oauth_attempts enable row level security;
alter table private.gmail_verification_attempts enable row level security;
revoke all on private.gmail_mailboxes, private.gmail_oauth_attempts, private.gmail_verification_attempts
  from public, anon, authenticated, service_role, bulkmailer_app, bulkmailer_gmail_writer;

drop function private.save_gmail_connection(uuid, text, text, text, timestamptz, text);

create function private.begin_gmail_oauth(
  p_user uuid, p_session uuid, p_connection uuid, p_digest text, p_verifier text, p_nonce text
) returns text language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 515));
  if exists (select 1 from public.account_controls where user_id = p_user and suspended_at is not null) then
    return 'unavailable';
  end if;
  if p_connection is not null and not exists (
    select 1 from public.gmail_connections where user_id = p_user and id = p_connection
  ) then return 'unavailable'; end if;
  delete from private.gmail_oauth_attempts where expires_at <= clock_timestamp();
  if (select count(*) from private.gmail_oauth_attempts where user_id = p_user) >= 10 then
    return 'try_later';
  end if;
  insert into private.gmail_oauth_attempts
    (state_digest, user_id, session_id, connection_id, verifier_ciphertext, nonce, expires_at)
    values (p_digest, p_user, p_session, p_connection, p_verifier, p_nonce, clock_timestamp() + interval '10 minutes');
  return 'ok';
end;
$$;

create function private.consume_gmail_oauth(p_user uuid, p_session uuid, p_digest text)
returns jsonb language sql security definer set search_path = '' as $$
  with attempt as (
    delete from private.gmail_oauth_attempts
    where state_digest = p_digest and user_id = p_user and session_id = p_session
      and expires_at > clock_timestamp()
    returning connection_id, verifier_ciphertext, nonce, started_at
  ) select to_jsonb(attempt) from attempt;
$$;

create function private.save_gmail_authorization(
  p_user uuid, p_connection uuid, p_started timestamptz, p_issuer text, p_subject text,
  p_email text, p_refresh text, p_client text, p_scope text
) returns text language plpgsql security definer set search_path = '' as $$
declare
  target public.gmail_connections%rowtype;
  mailbox uuid;
  saved_id uuid;
  refresh_ciphertext text;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 515));
  if exists (select 1 from public.account_controls where user_id = p_user and suspended_at is not null) then
    return 'unavailable';
  end if;
  select id into mailbox from private.gmail_mailboxes where issuer = p_issuer and subject = p_subject;
  if p_connection is not null then
    select * into target from public.gmail_connections where user_id = p_user and id = p_connection;
    if not found then return 'unavailable'; end if;
    if (target.mailbox_id is not null and target.mailbox_id is distinct from mailbox)
      or (target.mailbox_id is null and lower(target.gmail_email) <> lower(p_email))
    then return 'wrong_mailbox'; end if;
    if target.mailbox_id is null and exists (
      select 1 from public.gmail_connections where user_id = p_user and mailbox_id = mailbox
    ) then return 'already_connected'; end if;
  elsif mailbox is not null then
    select * into target from public.gmail_connections where user_id = p_user and mailbox_id = mailbox;
  end if;
  if target.id is not null and target.authorization_changed_at > p_started then
    if target.disconnected_at is null and target.authorization_status <> 'reconnect_required' then
      return 'already_connected';
    end if;
    return 'start_again';
  end if;
  if p_connection is null and target.id is not null and target.disconnected_at is null
    and target.authorization_status <> 'reconnect_required' and target.gmail_email = p_email
    and exists (select 1 from private.gmail_credentials where connection_id = target.id
      and oauth_client_id = p_client and scope = p_scope)
  then return 'already_connected'; end if;

  refresh_ciphertext := p_refresh;
  if refresh_ciphertext is null and target.mailbox_id is not null and target.disconnected_at is null
    and target.authorization_status in ('verification_pending', 'connected') then
    select encrypted_refresh_token into refresh_ciphertext from private.gmail_credentials
      where connection_id = target.id and oauth_client_id = p_client and scope = p_scope;
  end if;
  if refresh_ciphertext is null then return 'missing_refresh'; end if;

  if mailbox is null then
    insert into private.gmail_mailboxes (issuer, subject) values (p_issuer, p_subject)
      on conflict (issuer, subject) do nothing;
    select id into strict mailbox from private.gmail_mailboxes where issuer = p_issuer and subject = p_subject;
  end if;

  if target.id is null then
    insert into public.gmail_connections
      (user_id, gmail_email, mailbox_id, authorization_status, authorization_changed_at)
      values (p_user, p_email, mailbox, 'verification_pending', clock_timestamp()) returning id into saved_id;
  else
    update public.gmail_connections set mailbox_id = mailbox, gmail_email = p_email,
      authorization_status = 'verification_pending', disconnected_at = null, authorization_changed_at = clock_timestamp()
      where id = target.id returning id into saved_id;
  end if;
  insert into private.gmail_credentials (connection_id, encrypted_refresh_token, scope, oauth_client_id)
    values (saved_id, refresh_ciphertext, p_scope, p_client)
    on conflict (connection_id) do update set encrypted_access_token = null,
      encrypted_refresh_token = excluded.encrypted_refresh_token, token_expires_at = null,
      scope = excluded.scope, oauth_client_id = excluded.oauth_client_id;
  return 'saved';
end;
$$;

create function private.disconnect_gmail(p_user uuid, p_connection uuid)
returns text language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 515));
  if exists (select 1 from public.account_controls where user_id = p_user and suspended_at is not null) then
    return 'unavailable';
  end if;
  update public.gmail_connections set disconnected_at = coalesce(disconnected_at, clock_timestamp()),
    authorization_status = 'reconnect_required', authorization_changed_at = clock_timestamp()
    where id = p_connection and user_id = p_user;
  if not found then return 'unavailable'; end if;
  delete from private.gmail_credentials where connection_id = p_connection;
  delete from private.gmail_oauth_attempts where user_id = p_user and connection_id = p_connection;
  return 'disconnected';
end;
$$;

create function private.claim_gmail_verification(p_user uuid, p_connection uuid, p_client text, p_scope text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  target public.gmail_connections%rowtype;
  refresh_ciphertext text;
  operation_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 515));
  if exists (select 1 from public.account_controls where user_id = p_user and suspended_at is not null) then
    return jsonb_build_object('status', 'unavailable');
  end if;
  select * into target from public.gmail_connections
    where user_id = p_user and id = p_connection and disconnected_at is null;
  if not found or target.mailbox_id is null or target.authorization_status <> 'verification_pending' then
    return jsonb_build_object('status', 'unavailable');
  end if;
  select encrypted_refresh_token into refresh_ciphertext from private.gmail_credentials
    where connection_id = target.id and oauth_client_id = p_client and scope = p_scope;
  if refresh_ciphertext is null then
    update public.gmail_connections set authorization_status = 'reconnect_required',
      authorization_changed_at = clock_timestamp() where id = target.id;
    return jsonb_build_object('status', 'reconnect_required');
  end if;
  perform 1 from private.gmail_mailboxes where id = target.mailbox_id for update;
  if exists (select 1 from private.gmail_verification_attempts
    where mailbox_id = target.mailbox_id and attempted_at > clock_timestamp() - interval '24 hours')
    or (select count(*) from private.gmail_verification_attempts
      where user_id = p_user and attempted_at > clock_timestamp() - interval '24 hours') >= 5
  then return jsonb_build_object('status', 'try_later'); end if;
  insert into private.gmail_verification_attempts
    (mailbox_id, user_id, connection_id, authorization_changed_at)
    values (target.mailbox_id, p_user, p_connection, target.authorization_changed_at) returning id into operation_id;
  return jsonb_build_object('status', 'claimed', 'operation_id', operation_id,
    'email', target.gmail_email, 'refresh_ciphertext', refresh_ciphertext);
end;
$$;

create function private.finish_gmail_verification(p_user uuid, p_operation uuid, p_result text)
returns void language plpgsql security definer set search_path = '' as $$
declare attempt private.gmail_verification_attempts%rowtype;
begin
  if p_result not in ('accepted', 'rejected', 'reconnect_required') then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 515));
  update private.gmail_verification_attempts
    set outcome = case when p_result = 'accepted' then 'accepted' else 'rejected' end
    where id = p_operation and user_id = p_user and outcome = 'uncertain' returning * into attempt;
  if found and p_result in ('accepted', 'reconnect_required') then
    update public.gmail_connections set
      authorization_status = case when p_result = 'accepted' then 'connected' else 'reconnect_required' end,
      authorization_changed_at = clock_timestamp()
      where id = attempt.connection_id and user_id = p_user
        and authorization_changed_at = attempt.authorization_changed_at and disconnected_at is null;
  end if;
end;
$$;

revoke all on function
  private.begin_gmail_oauth(uuid, uuid, uuid, text, text, text),
  private.consume_gmail_oauth(uuid, uuid, text),
  private.save_gmail_authorization(uuid, uuid, timestamptz, text, text, text, text, text, text),
  private.disconnect_gmail(uuid, uuid),
  private.claim_gmail_verification(uuid, uuid, text, text),
  private.finish_gmail_verification(uuid, uuid, text)
  from public, anon, authenticated, service_role, bulkmailer_app;

grant execute on function
  private.begin_gmail_oauth(uuid, uuid, uuid, text, text, text),
  private.consume_gmail_oauth(uuid, uuid, text),
  private.save_gmail_authorization(uuid, uuid, timestamptz, text, text, text, text, text, text),
  private.disconnect_gmail(uuid, uuid),
  private.claim_gmail_verification(uuid, uuid, text, text),
  private.finish_gmail_verification(uuid, uuid, text)
  to bulkmailer_gmail_writer;

commit;
