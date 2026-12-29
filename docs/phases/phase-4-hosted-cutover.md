# Phase 4 hosted cutover

The owner authorized application schema replacement in the BulkMailer development project, `gpivkbjnwsvjxeemmqnd`. The versioned migrations are authoritative. The owner accepted deletion of obsolete application data and waived a separate application backup and restore rehearsal. Preserve the seven original Supabase Auth accounts, identities, sessions, Google login configuration, Storage and provider-managed objects. The application remains offline for public use.

## Scoped replacement

The [initial hosted inspection](phase-4-progress.md#hosted-sql-inspection--2026-12-30) documented schema drift. The coordinated cutover rechecked object ownership, dependencies, names, row counts, migration history and Auth before change. It found seven empty legacy application tables, seven Auth accounts and no migration history or role-name collisions. The [replacement SQL](phase-4-hosted-replacement.sql) locks and removes the seven legacy tables, their dependent application objects, the timestamp routine and both obsolete enum definitions. The baseline recreates `campaign_status`. Explicit `RESTRICT` protects objects outside the replacement scope.

The replacement and migration history were applied together in one transaction. Each migration file ran in sequence with the outer transaction controlling commits. Record each version, name and executed SQL in `supabase_migrations.schema_migrations` only after its statements succeed. The catalog gates compare the seven original Auth IDs, all application-table RLS flags, effective API grants, group capabilities and the obsolete objects before commit. Reload PostgREST's schema cache after the change.

Initial acceptance found that the hosted `postgres` administrator lacks grant authority on the provider-owned `auth` schema. The scoped `20261229000400_hosted_draft_identity.sql` correction reads the same transaction-local identity set by Express and preserves the draft routine's invoker mode and existing grants. The corrective migration and its history row committed together.

## Restricted development connections

Prefer the direct endpoint `db.gpivkbjnwsvjxeemmqnd.supabase.co:5432` and database `postgres` on this IPv6-capable workstation. For IPv4, use session pooler `aws-1-ap-southeast-1.pooler.supabase.com:5432` and the username format `<login>.gpivkbjnwsvjxeemmqnd`. Keep verified chain and hostname checks for both endpoints. Set `NODE_EXTRA_CA_CERTS` before Express starts, using the verified CA stored outside Git at `%LOCALAPPDATA%/BulkMailer/certificates/gpivkbjnwsvjxeemmqnd-db-ca.pem`. Put no certificate or SSL overrides in the database URLs. [Supabase connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres), [node-postgres SSL configuration](https://node-postgres.com/features/ssl)

`bulkmailer_app_login` inherits only `bulkmailer_app`. `bulkmailer_writer_login` inherits only `bulkmailer_gmail_writer`. Both logins have independent credentials and lack superuser, role and database creation, replication and BYPASSRLS privileges. Keep the administrator connection confined to the migration and verification. Keep database URLs in ignored backend environment configuration. Share only the server-side bridge key between Express and Next.js. [Backend environment example](../../backend/.env.example), [frontend environment example](../../frontend/.env.example)

## Acceptance and legacy retirement

Use the [provider acceptance matrix](../TESTING.md#phase-4-provider-acceptance). Anonymous and synthetic authenticated requests must establish actual PostgREST denial. Signed-in requests must exercise Next.js, Express and the restricted PostgreSQL pools. Verify pooled identity, rollback, the two-factor credential bridge and private credential denial. Use a controlled Google callback fixture and two confirmation-free admin-created synthetic accounts. Delete only the fixtures created for acceptance and recheck the original Auth count.

The transition enabled Express explicitly through hosted acceptance. The application now uses Express permanently. See the [completion report](phase-4-completion.md) for the runtime evidence and remaining verification scope.
