-- BulkMailer development project gpivkbjnwsvjxeemmqnd.
-- Run one complete lettered block at a time in the Supabase SQL Editor.
-- Keep the transaction wrapper. Each block returns section, object and evidence.

-- A. Database, migration history and object inventory
begin read only;
set local statement_timeout = '15s';
set local search_path = pg_catalog;

with history as (
  select c.oid, c.relkind, c.relnamespace,
         exists (select 1 from pg_attribute a where a.attrelid = c.oid
                 and a.attname = 'version' and a.attnum > 0 and not a.attisdropped
                 and a.atttypid in ('text'::regtype, 'varchar'::regtype)) as has_version
  from (values ('supabase_migrations', 'schema_migrations')) as expected(schema_name, table_name)
  left join pg_namespace n on n.nspname = expected.schema_name
  left join pg_class c on c.relnamespace = n.oid and c.relname = expected.table_name
), versions as (
  select case
    when oid is null then 'absent'
    when relkind not in ('r', 'p') or not has_version then 'unexpected definition'
    when not has_schema_privilege(relnamespace, 'USAGE') or not has_table_privilege(oid, 'SELECT')
         or row_security_active(oid) then 'visibility blocked'
    else 'readable'
  end as status,
  case when relkind in ('r', 'p') and has_version
            and has_schema_privilege(relnamespace, 'USAGE') and has_table_privilege(oid, 'SELECT')
            and not row_security_active(oid)
    then array(select unnest(xpath('/table/row/version/text()', query_to_xml(
      $sql$select version from supabase_migrations.schema_migrations
           where version ~ '^[0-9]{1,20}$' order by version$sql$, false, false, '')))::text)
  end as versions,
  case when relkind in ('r', 'p') and has_version
            and has_schema_privilege(relnamespace, 'USAGE') and has_table_privilege(oid, 'SELECT')
            and not row_security_active(oid)
    then (xpath('/table/row/unexpected_versions/text()', query_to_xml(
      $sql$select count(*) as unexpected_versions from supabase_migrations.schema_migrations
           where version is null or version !~ '^[0-9]{1,20}$'$sql$, false, false, '')))[1]::text::bigint
  end as unexpected_versions
  from history
), inventory as (
  select n.nspname, pg_get_userbyid(n.nspowner) as owner,
         (select jsonb_agg(jsonb_build_object('name', c.relname, 'kind', c.relkind) order by c.relname)
          from pg_class c where c.relnamespace = n.oid
            and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')) as relations,
         (select jsonb_agg(format('%I(%s)', p.proname, oidvectortypes(p.proargtypes)) order by p.proname, p.oid)
          from pg_proc p where p.pronamespace = n.oid) as routines
  from pg_namespace n where n.nspname in ('public', 'private')
)
select 'A database' as section, current_database() as object,
       jsonb_build_object('version', current_setting('server_version'),
         'version_num', current_setting('server_version_num'), 'read_only', current_setting('transaction_read_only'),
         'auth_users_present', exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                                     where n.nspname = 'auth' and c.relname = 'users')) as evidence
union all
select 'A history', 'supabase_migrations.schema_migrations',
       jsonb_build_object('status', status, 'versions', versions, 'unexpected_version_count', unexpected_versions,
         'legacy_recorded', '20261229000100' = any(versions),
         'foundations_recorded', '20261229000200' = any(versions),
         'permissions_recorded', '20261229000300' = any(versions))
from versions
union all
select 'A schema', nspname, jsonb_build_object('owner', owner, 'relations', relations, 'routines', routines)
from inventory
order by section, object;
rollback;

-- B. Schema parity. Fingerprints retain comparisons without exposing SQL literals or routine bodies.
begin read only;
set local statement_timeout = '15s';
set local search_path = pg_catalog;

with relations as (
  select c.*, n.nspname
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'private') and c.relkind in ('r', 'p', 'v', 'm', 'f')
), definitions as (
  select r.oid, 'columns' as category, a.attnum::text as key, a.attnum as position,
         jsonb_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod),
           'not_null', a.attnotnull, 'identity', a.attidentity, 'generated', a.attgenerated) as properties,
         pg_get_expr(d.adbin, d.adrelid) as definition
  from relations r join pg_attribute a on a.attrelid = r.oid
  left join pg_attrdef d on d.adrelid = r.oid and d.adnum = a.attnum
  where a.attnum > 0 and not a.attisdropped
  union all
  select r.oid, 'constraints', c.conname, 0,
         jsonb_build_object('kind', c.contype, 'validated', c.convalidated,
           'deferrable', c.condeferrable, 'initially_deferred', c.condeferred), pg_get_constraintdef(c.oid)
  from relations r join pg_constraint c on c.conrelid = r.oid
  union all
  select r.oid, 'indexes', c.relname, 0,
         jsonb_build_object('unique', i.indisunique, 'primary', i.indisprimary,
           'valid', i.indisvalid, 'ready', i.indisready), pg_get_indexdef(c.oid)
  from relations r join pg_index i on i.indrelid = r.oid join pg_class c on c.oid = i.indexrelid
  union all
  select r.oid, 'triggers', t.tgname, 0, jsonb_build_object('enabled', t.tgenabled), pg_get_triggerdef(t.oid)
  from relations r join pg_trigger t on t.tgrelid = r.oid where not t.tgisinternal
  union all
  select r.oid, 'policies', p.polname, 0,
         jsonb_build_object('command', p.polcmd, 'permissive', p.polpermissive,
           'roles', array(select case when role_oid = 0 then 'PUBLIC' else pg_get_userbyid(role_oid) end
                          from unnest(p.polroles) as roles(role_oid) order by 1)),
         concat('USING ', pg_get_expr(p.polqual, p.polrelid), ' WITH CHECK ', pg_get_expr(p.polwithcheck, p.polrelid))
  from relations r join pg_policy p on p.polrelid = r.oid
), groups as (
  select oid, category, jsonb_agg(jsonb_build_object('key', key, 'properties', properties,
           'definition', regexp_replace(definition, $re$'(?:''|[^'])*'$re$, '<literal>', 'g'),
           'definition_fingerprint', md5(definition)) order by position, key) as objects
  from definitions group by oid, category
)
select 'B relation' as section, format('%I.%I', r.nspname, r.relname) as object,
       jsonb_build_object('kind', r.relkind, 'owner', pg_get_userbyid(r.relowner),
         'rls_enabled', r.relrowsecurity, 'rls_forced', r.relforcerowsecurity, 'definitions',
         coalesce((select jsonb_object_agg(category, objects) from groups g where g.oid = r.oid), '{}'::jsonb),
         'view_definition_fingerprint', case when r.relkind in ('v', 'm') then md5(pg_get_viewdef(r.oid)) end) as evidence
from relations r
union all
select 'B routine', format('%I.%I(%s)', n.nspname, p.proname, oidvectortypes(p.proargtypes)),
       jsonb_build_object('kind', p.prokind, 'owner', pg_get_userbyid(p.proowner), 'language', l.lanname,
         'returns', format_type(p.prorettype, null), 'returns_set', p.proretset, 'volatility', p.provolatile,
         'security_definer', p.prosecdef, 'strict', p.proisstrict, 'leakproof', p.proleakproof,
         'search_path', (select regexp_replace(setting, $re$'(?:''|[^'])*'$re$, '<literal>', 'g')
                         from unnest(p.proconfig) as s(setting) where setting like 'search_path=%' limit 1),
         'definition_fingerprint', case when p.prokind in ('f', 'p', 'w') then md5(pg_get_functiondef(p.oid)) end)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang
where n.nspname in ('public', 'private') or (n.nspname = 'auth' and p.proname = 'uid')
union all
select 'B enum', format('%I.%I', n.nspname, t.typname),
       jsonb_build_object('labels', jsonb_agg(e.enumlabel order by e.enumsortorder))
from pg_type t join pg_namespace n on n.oid = t.typnamespace join pg_enum e on e.enumtypid = t.oid
where n.nspname in ('public', 'private') group by n.nspname, t.typname
union all
select 'B extension', e.extname, jsonb_build_object('version', e.extversion, 'schema', n.nspname)
from pg_extension e join pg_namespace n on n.oid = e.extnamespace
order by section, object;
rollback;

-- C. Exact database totals. Missing relations and incomplete visibility have a null count.
begin isolation level repeatable read read only;
set local statement_timeout = '15s';
set local search_path = pg_catalog;
set local row_security = off;

with expected(schema_name, table_name) as (values
  ('public', 'templates'), ('public', 'gmail_connections'), ('public', 'campaigns'),
  ('public', 'campaign_attachments'), ('public', 'campaign_recipients'), ('auth', 'users')
), visibility as (
  select e.*, case
    when c.oid is null then 'absent'
    when c.relkind <> 'r' or exists (select 1 from pg_inherits where inhparent = c.oid) then 'unexpected relation type'
    when not has_schema_privilege(n.oid, 'USAGE') or not has_table_privilege(c.oid, 'SELECT')
         or row_security_active(c.oid) then 'visibility blocked'
    else 'exact'
  end as status
  from expected e left join pg_namespace n on n.nspname = e.schema_name
  left join pg_class c on c.relnamespace = n.oid and c.relname = e.table_name
)
select 'C database totals' as section, format('%I.%I', schema_name, table_name) as object,
       jsonb_build_object('status', status, 'count', case when status = 'exact' then
         (xpath('/table/row/total/text()', query_to_xml(
           format('select count(*) as total from %I.%I', schema_name, table_name), false, false, '')))[1]::text::bigint
         end) as evidence
from visibility order by object;
rollback;

-- D. Legacy integrity. Duplicate counts include every row in each duplicate group.
-- Legacy primary keys are stricter than the new owner/campaign-plus-ID unique keys.
begin isolation level repeatable read read only;
set local statement_timeout = '30s';
set local search_path = pg_catalog;
set local row_security = off;

with required(schema_name, table_name, columns) as (values
  ('auth', 'users', array['id:uuid','raw_user_meta_data:jsonb']),
  ('public', 'templates', array['id:uuid','user_id:uuid','name:text','subject_template:text','body_template:text',
                                'created_at:timestamp with time zone','updated_at:timestamp with time zone']),
  ('public', 'gmail_connections', array['id:uuid','user_id:uuid','gmail_email:text','encrypted_access_token:text',
                                       'encrypted_refresh_token:text','token_expires_at:timestamp with time zone','scope:text',
                                       'created_at:timestamp with time zone','updated_at:timestamp with time zone']),
  ('public', 'campaigns', array['id:uuid','user_id:uuid','template_id:uuid','gmail_connection_id:uuid','name:text',
                                'description:text','subject_template:text','body_template:text','status:public.campaign_status',
                                'recipient_count:integer','sent_count:integer','failed_count:integer',
                                'created_at:timestamp with time zone','updated_at:timestamp with time zone']),
  ('public', 'campaign_attachments', array['id:uuid','campaign_id:uuid','filename:text','storage_path:text',
                                          'file_size_bytes:bigint','created_at:timestamp with time zone']),
  ('public', 'campaign_recipients', array['id:uuid','campaign_id:uuid','row_index:integer','recipient_email:text',
                                         'variables:jsonb','attachment_id:uuid','created_at:timestamp with time zone'])
), checks as (
  select format('%I.%I', r.schema_name, r.table_name) as source, c.oid,
         c.relkind = 'r' and not exists (select 1 from pg_inherits where inhparent = c.oid) as legacy_table,
         has_schema_privilege(n.oid, 'USAGE') and has_table_privilege(c.oid, 'SELECT')
           and not row_security_active(c.oid) as full_visibility,
         array(select spec from unnest(r.columns) as specs(spec) where not exists (
           select 1 from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
           and a.attname = split_part(spec, ':', 1) and format_type(a.atttypid, null) = split_part(spec, ':', 2)
         )) as missing_or_different_columns
  from required r left join pg_namespace n on n.nspname = r.schema_name
  left join pg_class c on c.relnamespace = n.oid and c.relname = r.table_name
), blocked as (
  select * from checks where oid is null or not legacy_table or not full_visibility or cardinality(missing_or_different_columns) > 0
), result as (
  select case when not exists (select 1 from blocked) then query_to_xml($sql$
    select 'template_missing_auth_owner' as category, count(*) as affected from public.templates t
      where t.user_id is not null and not exists (select 1 from auth.users u where u.id = t.user_id)
    union all select 'sender_missing_auth_owner', count(*) from public.gmail_connections g
      where g.user_id is not null and not exists (select 1 from auth.users u where u.id = g.user_id)
    union all select 'campaign_missing_auth_owner', count(*) from public.campaigns c
      where c.user_id is not null and not exists (select 1 from auth.users u where u.id = c.user_id)
    union all select 'campaign_missing_template', count(*) from public.campaigns c
      where c.template_id is not null and not exists (select 1 from public.templates t where t.id = c.template_id)
    union all select 'campaign_cross_owner_template', count(*) from public.campaigns c
      where exists (select 1 from public.templates t where t.id = c.template_id and t.user_id is distinct from c.user_id)
    union all select 'campaign_missing_sender', count(*) from public.campaigns c
      where c.gmail_connection_id is not null and not exists (select 1 from public.gmail_connections g where g.id = c.gmail_connection_id)
    union all select 'campaign_cross_owner_sender', count(*) from public.campaigns c
      where exists (select 1 from public.gmail_connections g where g.id = c.gmail_connection_id and g.user_id is distinct from c.user_id)
    union all select 'attachment_missing_campaign', count(*) from public.campaign_attachments a
      where a.campaign_id is not null and not exists (select 1 from public.campaigns c where c.id = a.campaign_id)
    union all select 'recipient_missing_campaign', count(*) from public.campaign_recipients r
      where r.campaign_id is not null and not exists (select 1 from public.campaigns c where c.id = r.campaign_id)
    union all select 'recipient_missing_attachment', count(*) from public.campaign_recipients r
      where r.attachment_id is not null and not exists (select 1 from public.campaign_attachments a where a.id = r.attachment_id)
    union all select 'recipient_cross_campaign_attachment', count(*) from public.campaign_recipients r
      where exists (select 1 from public.campaign_attachments a where a.id = r.attachment_id and a.campaign_id is distinct from r.campaign_id)
    union all select 'negative_attachment_bytes', count(*) from public.campaign_attachments where file_size_bytes < 0
    union all select 'negative_recipient_row_index', count(*) from public.campaign_recipients where row_index < 0
    union all select 'auth_user_missing_id', count(*) from auth.users where id is null
    union all select 'template_missing_required_value', count(*) from public.templates
      where id is null or user_id is null or name is null or subject_template is null or body_template is null
         or created_at is null or updated_at is null
    union all select 'sender_missing_required_value', count(*) from public.gmail_connections
      where id is null or user_id is null or gmail_email is null or encrypted_access_token is null
         or encrypted_refresh_token is null or created_at is null or updated_at is null
    union all select 'campaign_missing_required_value', count(*) from public.campaigns
      where id is null or user_id is null or gmail_connection_id is null or name is null or description is null
         or subject_template is null or body_template is null or status is null or recipient_count is null
         or sent_count is null or failed_count is null or created_at is null or updated_at is null
    union all select 'attachment_missing_required_value', count(*) from public.campaign_attachments
      where id is null or campaign_id is null or filename is null or storage_path is null or created_at is null
    union all select 'recipient_missing_required_value', count(*) from public.campaign_recipients
      where id is null or campaign_id is null or row_index is null or recipient_email is null
         or variables is null or created_at is null
    union all select 'duplicate_auth_user_id', coalesce(sum(n), 0) from
      (select count(*) n from auth.users group by id having count(*) > 1) d
    union all select 'duplicate_template_id', coalesce(sum(n), 0) from
      (select count(*) n from public.templates group by id having count(*) > 1) d
    union all select 'duplicate_sender_id', coalesce(sum(n), 0) from
      (select count(*) n from public.gmail_connections group by id having count(*) > 1) d
    union all select 'duplicate_sender_owner', coalesce(sum(n), 0) from
      (select count(*) n from public.gmail_connections group by user_id having count(*) > 1) d
    union all select 'duplicate_campaign_id', coalesce(sum(n), 0) from
      (select count(*) n from public.campaigns group by id having count(*) > 1) d
    union all select 'duplicate_attachment_id', coalesce(sum(n), 0) from
      (select count(*) n from public.campaign_attachments group by id having count(*) > 1) d
    union all select 'duplicate_attachment_filename_per_campaign', coalesce(sum(n), 0) from
      (select count(*) n from public.campaign_attachments group by campaign_id, filename having count(*) > 1) d
    union all select 'duplicate_recipient_id', coalesce(sum(n), 0) from
      (select count(*) n from public.campaign_recipients group by id having count(*) > 1) d
    union all select 'duplicate_recipient_index_per_campaign', coalesce(sum(n), 0) from
      (select count(*) n from public.campaign_recipients group by campaign_id, row_index having count(*) > 1) d
    union all select 'duplicate_recipient_address_per_campaign', coalesce(sum(n), 0) from
      (select count(*) n from public.campaign_recipients group by campaign_id, recipient_email having count(*) > 1) d
  $sql$, false, false, '') end as counts
)
select 'D integrity' as section, x.category as object, jsonb_build_object('affected_rows', x.affected) as evidence
from result cross join lateral xmltable('/table/row' passing counts
  columns category text path 'category', affected bigint path 'affected') as x
union all
select 'D source blocked', source,
       jsonb_build_object('missing_relation', oid is null, 'legacy_table', legacy_table,
         'full_visibility', full_visibility, 'missing_or_different_columns', missing_or_different_columns)
from blocked order by section, object;
rollback;

-- E. Security. ACL rows include PUBLIC and the grantor. Effective privileges include inheritance.
begin read only;
set local statement_timeout = '15s';
set local search_path = pg_catalog;

with recursive expected_roles(name) as (values
  ('anon'), ('authenticated'), ('service_role'), ('authenticator'), ('postgres'), ('supabase_admin'),
  ('bulkmailer_app'), ('bulkmailer_gmail_writer'), ('bulkmailer_app_login'), ('bulkmailer_writer_login')
), objects as (
  select n.oid, 'schema' as kind, format('%I', n.nspname) as name, n.nspowner as owner,
         coalesce(n.nspacl, acldefault('n', n.nspowner)) as acl
  from pg_namespace n where n.nspname in ('public', 'private', 'auth', 'supabase_migrations')
  union all
  select c.oid, 'relation', format('%I.%I', n.nspname, c.relname), c.relowner,
         coalesce(c.relacl, acldefault(case when c.relkind = 'S' then 's'::"char" else 'r'::"char" end, c.relowner))
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where (n.nspname in ('public', 'private') and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S'))
     or (n.nspname = 'auth' and c.relname = 'users')
     or (n.nspname = 'supabase_migrations' and c.relname = 'schema_migrations')
  union all
  select p.oid, 'routine', format('%I.%I(%s)', n.nspname, p.proname, oidvectortypes(p.proargtypes)), p.proowner,
         coalesce(p.proacl, acldefault('f', p.proowner))
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') or (n.nspname = 'auth' and p.proname = 'uid')
), columns as (
  select o.*, a.attname, a.attnum, a.attacl,
         o.name in ('public.gmail_connections', 'private.gmail_credentials')
           and a.attname in ('encrypted_access_token', 'encrypted_refresh_token', 'token_expires_at', 'scope') as credentials
  from objects o join pg_attribute a on o.kind = 'relation' and a.attrelid = o.oid
  where a.attnum > 0 and not a.attisdropped
), seed_roles as (
  select oid from pg_roles where rolname in (select name from expected_roles) or rolname = current_user
  union select owner from objects
  union select x.grantee from objects o cross join lateral aclexplode(o.acl) x where x.grantee <> 0
  union select x.grantee from columns c cross join lateral aclexplode(c.attacl) x where x.grantee <> 0
), relevant_roles(oid) as (
  select oid from seed_roles
  union
  select case when m.member = r.oid then m.roleid else m.member end
  from relevant_roles r join pg_auth_members m on r.oid in (m.member, m.roleid)
), role_info as (
  select r.oid, r.rolname, r.rolcanlogin, r.rolinherit, r.rolsuper, r.rolbypassrls,
         r.rolcreaterole, r.rolcreatedb, r.rolreplication, r.rolconnlimit
  from pg_roles r join relevant_roles rr on rr.oid = r.oid
), effective_roles as (
  select oid, rolname from role_info where rolname in (select name from expected_roles)
  union select r.oid, r.rolname from role_info r where r.oid in (select owner from objects)
), object_acl as (
  select o.oid, o.kind, jsonb_agg(jsonb_build_object(
         'grantee', case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end,
         'grantor', pg_get_userbyid(x.grantor), 'privilege', x.privilege_type, 'grantable', x.is_grantable)
         order by x.grantee, x.grantor, x.privilege_type) as entries
  from objects o cross join lateral aclexplode(o.acl) x group by o.oid, o.kind
), effective as (
  select o.oid, o.kind, r.rolname, jsonb_agg(privilege order by privilege) as privileges
  from objects o cross join effective_roles r
  left join pg_class c on o.kind = 'relation' and c.oid = o.oid
  cross join lateral unnest(case
    when o.kind = 'schema' then array['USAGE','CREATE']
    when o.kind = 'routine' then array['EXECUTE']
    when c.relkind = 'S' then array['USAGE','SELECT','UPDATE']
    when current_setting('server_version_num')::int >= 170000
      then array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']
    else array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] end) as p(privilege)
  where case when o.kind = 'schema' then has_schema_privilege(r.oid, o.oid, p.privilege)
             when o.kind = 'routine' then has_function_privilege(r.oid, o.oid, p.privilege)
             when c.relkind = 'S' then has_sequence_privilege(r.oid, o.oid, p.privilege)
             else has_table_privilege(r.oid, o.oid, p.privilege) end
  group by o.oid, o.kind, r.rolname
)
select 'E object access' as section, o.name as object,
       jsonb_build_object('kind', o.kind, 'owner', pg_get_userbyid(o.owner), 'acl', coalesce(a.entries, '[]'::jsonb),
         'effective', coalesce((select jsonb_object_agg(rolname, privileges) from effective e
                                where e.oid = o.oid and e.kind = o.kind), '{}'::jsonb)) as evidence
from objects o left join object_acl a on a.oid = o.oid and a.kind = o.kind
union all
select 'E column access', c.name || '.' || quote_ident(c.attname),
       jsonb_build_object('column_acl', coalesce((select jsonb_agg(jsonb_build_object(
           'grantee', case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end,
           'grantor', pg_get_userbyid(x.grantor), 'privilege', x.privilege_type, 'grantable', x.is_grantable)
           order by x.grantee, x.grantor, x.privilege_type) from aclexplode(c.attacl) x), '[]'::jsonb),
         'effective', (select jsonb_object_agg(r.rolname, jsonb_build_object(
           'select', has_column_privilege(r.oid, c.oid, c.attnum, 'SELECT'),
           'update', has_column_privilege(r.oid, c.oid, c.attnum, 'UPDATE'),
           'insert', has_column_privilege(r.oid, c.oid, c.attnum, 'INSERT'),
           'references', has_column_privilege(r.oid, c.oid, c.attnum, 'REFERENCES'))) from effective_roles r))
from columns c where c.credentials or c.attacl is not null
union all
select 'E role', r.rolname, jsonb_build_object('present', true, 'login', r.rolcanlogin, 'inherit', r.rolinherit,
         'superuser', r.rolsuper, 'bypass_rls', r.rolbypassrls, 'create_role', r.rolcreaterole,
         'create_db', r.rolcreatedb, 'replication', r.rolreplication, 'connection_limit', r.rolconnlimit)
from role_info r
union all
select 'E role', e.name, jsonb_build_object('present', false)
from expected_roles e where not exists (select 1 from role_info r where r.rolname = e.name)
union all
select 'E membership', format('%I -> %I', pg_get_userbyid(m.member), pg_get_userbyid(m.roleid)),
       jsonb_build_object('grantor', pg_get_userbyid(m.grantor), 'admin_option', m.admin_option,
         'inherit_option', to_jsonb(m)->'inherit_option', 'set_option', to_jsonb(m)->'set_option',
         'effective_usage', pg_has_role(m.member, m.roleid, 'USAGE'))
from pg_auth_members m join relevant_roles r on r.oid = m.member
union all
select 'E default acl', format('%s / %s / %s', pg_get_userbyid(d.defaclrole),
         case when d.defaclnamespace = 0 then 'global' else n.nspname end, d.defaclobjtype),
       jsonb_build_object('grantee', case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end,
         'grantor', pg_get_userbyid(x.grantor), 'privilege', x.privilege_type, 'grantable', x.is_grantable)
from pg_default_acl d left join pg_namespace n on n.oid = d.defaclnamespace
left join lateral aclexplode(d.defaclacl) x on true
where (n.nspname in ('public', 'private', 'auth') or (d.defaclnamespace = 0 and d.defaclrole in (select oid from relevant_roles)))
union all
select 'E database', current_database(), jsonb_build_object('owner', pg_get_userbyid(d.datdba),
         'effective_connect', (select jsonb_object_agg(r.rolname, has_database_privilege(r.oid, d.oid, 'CONNECT'))
                               from effective_roles r))
from pg_database d where d.datname = current_database()
order by section, object;
rollback;

-- F. Connection capacity. The activity view contributes only aggregate counts.
begin read only;
set local statement_timeout = '15s';
set local search_path = pg_catalog;

select 'F capacity' as section, current_database() as object,
       jsonb_build_object('max_connections', current_setting('max_connections')::int,
         'superuser_reserved_connections', current_setting('superuser_reserved_connections')::int,
         'reserved_connections', current_setting('reserved_connections', true)::int,
         'database_connection_limit', d.datconnlimit,
         'client_backends_cluster', count(*) filter (where a.backend_type = 'client backend'),
         'client_backends_database', count(*) filter (where a.backend_type = 'client backend' and a.datid = d.oid),
         'inspection_role_can_see_all_activity', r.rolsuper or pg_has_role(current_user, 'pg_read_all_stats', 'USAGE')) as evidence
from pg_database d cross join pg_stat_activity a join pg_roles r on r.rolname = current_user
where d.datname = current_database()
group by d.oid, d.datconnlimit, r.rolsuper;
rollback;
