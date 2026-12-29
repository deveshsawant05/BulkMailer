-- BulkMailer development cutover. Execute only inside the same transaction as
-- the three versioned migrations and their migration-history records.
-- Verify the target and inspect dependencies before running this script.

lock table public.email_logs, public.campaign_jobs, public.campaign_recipients,
  public.campaign_attachments, public.campaigns, public.gmail_connections,
  public.templates in access exclusive mode;

do $$
begin
  if (select count(*) from auth.users) <> 7 then
    raise exception 'Unexpected original Auth account count';
  end if;
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    raise exception 'Unexpected migration history';
  end if;
  if to_regnamespace('private') is not null or exists (
    select 1 from pg_catalog.pg_roles where rolname in (
      'bulkmailer_app', 'bulkmailer_gmail_writer',
      'bulkmailer_app_login', 'bulkmailer_writer_login'
    )
  ) then
    raise exception 'Unexpected Phase 4 schema or role already exists';
  end if;
end
$$;

-- RESTRICT stops the transaction if an unaccounted external object depends on
-- anything in the removal list. Table-owned triggers, constraints and RLS
-- policies are removed with their tables.
drop table public.email_logs restrict;
drop table public.campaign_jobs restrict;
drop table public.campaign_recipients restrict;
drop table public.campaign_attachments restrict;
drop table public.campaigns restrict;
drop table public.gmail_connections restrict;
drop table public.templates restrict;
drop function public.set_updated_at() restrict;
drop type public.job_status restrict;
drop type public.campaign_status restrict;
