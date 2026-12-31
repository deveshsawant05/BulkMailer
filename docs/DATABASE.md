# Database

The BulkMailer development project uses PostgreSQL 17.12 and the [versioned Phase 4 migrations](../supabase/migrations/). The three approved migrations replaced the empty legacy application tables. A fourth migration adapts the draft routine to Supabase's provider-owned Auth schema permissions. The cutover preserved the seven Auth accounts present at that checkpoint. The current development project records migrations through `20261229000700`. Use the migrations for a fresh application schema on an authorized Supabase project. [Hosted cutover](phases/phase-4-hosted-cutover.md)

## Application tables

| Schema | Tables and behavior |
| --- | --- |
| `public` | Templates and sender metadata live in `templates` and `gmail_connections`. Express serves the existing template and sender workflows. |
| `public` | `campaigns` and `campaign_recipients` store drafts and their ordered recipients. Owner-matched composite foreign keys protect template and sender references. Drafts are valid without a sender at the database boundary. |
| `public` | `campaign_attachments` and `campaign_recipient_attachments` hold campaign files and recipient selections. Composite foreign keys require both sides of a selection to share the same campaign. Phase 8 adds lifecycle and reservation fields, draft-only application writes and a restricted maintenance role. |
| `public` | `profiles`, `user_preferences`, `account_controls`, `template_categories`, `template_favourites`, `template_variables` and `signatures` are foundations. The migrations backfill profiles, seed categories and support suspension checks in Express. |
| `public` | `contacts`, `contact_fields`, `contact_field_values`, `contact_tags`, `contact_tag_members`, `recipient_lists` and `recipient_list_members` support reusable recipient workflows. Composite foreign keys keep joined records within one owner. |
| `private` | `gmail_mailboxes` stores the unique verified Google issuer and subject. `gmail_credentials` holds per-connection encrypted authorization. `gmail_oauth_attempts` holds short-lived session-bound state hashes and encrypted PKCE verifiers. `gmail_verification_attempts` records outcome, mailbox, message and envelope-address counts. `admin_audit_events` is a foundation. |

Phase 5 adds three private RLS-protected tables to the 22 Phase 4 application tables. The obsolete delivery tables and `job_status` enum were removed. Existing UI workflows cover templates, Gmail sender authorization, campaign drafts and dashboard statistics. The foundation tables precede their feature workflows.

Phase 9 migrations `20261229000900` through `20261229000902` extend the existing restricted schema and are recorded in hosted development. Both configured direct runtime logins passed with the project CA loaded via `NODE_EXTRA_CA_CERTS` before Node startup. The workbook uses the existing CC and BCC arrays and keeps database row order. The campaign row identity is independent of the primary email. An included email address can appear in separate messages. Draft settings have their own revision, step index and optional display-name override. The recipient workbook retains its existing independent revision.

Duplication locks the owned source campaign and copies composition, recipient rows and image references in one application transaction. The copy has fresh campaign and recipient IDs. Filenames and replacement counts carry over, and file uploads and assignment records start empty. The suppression relation uses an owner and normalized email key with a fixed reason, RLS and restricted Express access. Checklist dismissal lives in `user_preferences`. Hosted development records all three migrations.

## Roles and routines

Express connects through separate restricted PostgreSQL logins. The application login inherits `bulkmailer_app` and sets the independently verified user ID as a transaction-local value. RLS scopes business rows. The invoker routine `public.create_campaign_draft` uses the same identity to insert the draft and its recipients atomically. The routine reads the transaction setting directly because the hosted administrator cannot grant usage of the provider-owned `auth` schema.

The Gmail writer login inherits `bulkmailer_gmail_writer` and can execute the fixed-search-path private routines under the independently verified caller. The application role can read owned sender metadata and update only the display name. It has no private schema access or access to the shared mailbox key. The Gmail writer has no direct private table reads or writes. Both roles lack table ownership and BYPASSRLS. Browser API roles have no direct application table or routine access.

One owned connection is allowed per user and mailbox. The credential writer serializes same-owner mutations and mailbox verification claims. The global issuer/subject constraint resolves simultaneous connections across owners. Disconnect removes the local credential and keeps the connection, mailbox and campaign reference. Legacy rows retain their existing IDs and require an explicitly targeted fresh authorization. A legacy email comparison limits the reconnect target, while only Google's verified issuer and subject attach it to the shared identity.
The migration history records `20261229000100`, `20261229000200`, `20261229000300` `20261229000400` and `20261229000500`. `supabase/schema.sql` is a historical baseline fixture used by the tests. [Testing](TESTING.md)

## Phase 7 recipients

Migration `20261229000700` grants contact, taxonomy and membership access only to the restricted application role, with transaction-local owner RLS and same-owner foreign keys. Contact uniqueness uses the existing owner and normalized email key. An owner-scoped transaction lock serializes contact imports and taxonomy changes. Field deletion cascades contact values, and list and tag deletion cascades only their memberships.

Campaign rows retain ordered IDs, free-text values, existing CC/BCC fields and inclusion state. The generated included identity enforces one included primary address per draft using lowercased, trimmed email. Deferred unique constraints permit row reordering and address swaps in an atomic edit. Draft recipient updates lock the campaign and check a workbook revision. Source contact and list IDs are absent from campaign recipient rows. Restrictive policies limit application writes and campaign deletion to drafts.

## Phase 6 templates and images

Migration `20261229000600` adds explicit JSON editor content and a revision for optimistic concurrency. Existing visual design comments are decoded and validated on demand. Templates with unavailable designs preserve preview and export. Published originals have a null owner and a publication timestamp. Callers copy them through Express into personal records. Campaign snapshots copy subject, sanitized HTML, resolved variable definitions, image references and source name in one transaction. Draft refresh preserves recipients. Deleting the source clears its foreign key while retaining the snapshot.

Image metadata and references use RLS and explicit grants. Asset reservations precede S3 writes. Reference changes update the last-unreferenced timestamp, and cleanup claims eligible rows before deleting objects. The maintenance functions have no execute grants for browser roles or the normal Express runtime. [Storage guide](ARCHITECTURE.md#object-storage)

The upload reservation holds a transaction-scoped lock keyed by account while measuring and inserting image bytes. Pending and deleting rows remain included in the 50 MiB allowance until retryable cleanup finishes. Reference insertion and cleanup claims serialize on the asset row. A claimed asset cannot gain a new reference. The disposable PostgreSQL 17 acceptance test covers both lock orders and failure recovery. [Phase 6 results](phases/phase-6-completion.md#managed-images)

## Phase 10 delivery migration

Migration `20261229001000` adds four private delivery tables and a private usage view. A partial unique index protects the shared mailbox across accounts. Each intended message gets at most one submission authorization. Usage distinguishes message and envelope-address counts, test sends, sender verifications and synthetic activity. Runtime roles have scoped routine privileges and browser roles have no direct access. [Phase 10 evidence](phases/phase-10-progress.md)

## Phase 11 delivery scheduling and history

Hosted development records `20261229001100` through `20261229001104`. Private delivery executions store UTC eligibility, the IANA zone, initial grace deadline, durable acceptance order and mailbox slot. Private message records retain provider authorization and retry eligibility. Connections to the same mailbox use the shared rolling ledger and provider-wait timestamp. Restricted runtime roles execute purpose-specific functions. [Delivery behavior](phases/phase-11-progress.md)

## Phase 12 deployment gates

Phase 12 preparation adds no migration. Recheck the hosted ledger, restricted logins, CA, hostname validation and connection budgets before deployment. Sharing a project requires durable execution environment isolation before a hosted scheduler can run. See the [backup and recovery procedure](DEPLOYMENT.md#backup-and-recovery).
