# Database

The configured deployment still uses the legacy snapshot below. The Phase 4 migration chain has passed fresh and populated PGlite checks and a fresh disposable PostgreSQL 17.12 run. Applying the chain to the configured database requires read-only preflight and a separately approved, coordinated migration and application switch. [Approved design](phases/phase-4-database-design.md), [local evidence](phases/phase-4-progress.md) and [cutover runbook](phases/phase-4-hosted-cutover.md)

Apply [`supabase/schema.sql`](../supabase/schema.sql) once to a fresh Supabase project. Offline migration tests apply the SQL in memory. The schema expects `auth.users` and `auth.uid()` from Supabase Auth. Review and separately authorize any change to an existing database.

| Table | Keys and relationships |
| --- | --- |
| `templates` | UUID primary key, `user_id` references `auth.users`, index on owner and descending update time. |
| `gmail_connections` | UUID primary key and unique `user_id` referencing `auth.users`. Stores sender metadata, encrypted access and refresh tokens, expiry, and scope. |
| `campaigns` | UUID primary key, owner and Gmail connection foreign keys, optional template FK that becomes null on template deletion. Index on owner, status, and descending creation time. Defaults to `DRAFT`. |
| `campaign_attachments` | UUID primary key, campaign FK, unique filename per campaign. Holds storage metadata. |
| `campaign_recipients` | UUID primary key, campaign FK, optional attachment FK that becomes null on attachment deletion. Row index and recipient address are each unique within a campaign. Indexes cover campaign and campaign/address. |

Owner and campaign deletions cascade along their required ownership relationships. Templates, campaigns, and Gmail connections refresh `updated_at` via triggers. Authenticated users receive table grants, with RLS policies restricting owner rows and using parent campaign ownership for recipients and attachments. Campaign writes also check sender and optional template ownership.

`public.create_campaign_draft` executes as the caller and inserts a campaign and its ordered recipients in one transaction. An insert failure rolls back the draft. Anonymous callers cannot execute the routine. The [integration tests](../frontend/tests/integration/database.test.cjs) exercise the unchanged SQL under disposable roles.

SEC-003 in the [security register](SECURITY_FINDINGS.md) covers owner access to encrypted token columns. There is no delivery job table or active attachment workflow. Changes to RLS, schema design, and generated database types belong to later approved phases.
