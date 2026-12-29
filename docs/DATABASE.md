# Database

The BulkMailer development project uses PostgreSQL 17.12 and the [versioned Phase 4 migrations](../supabase/migrations/). The three approved migrations replaced the empty legacy application tables. A fourth migration adapts the draft routine to Supabase's provider-owned Auth schema permissions. The project retains the seven original Auth accounts. Use the migrations for a fresh application schema on an authorized Supabase project. [Hosted cutover](phases/phase-4-hosted-cutover.md)

## Application tables

| Schema | Tables and behavior |
| --- | --- |
| `public` | Templates and sender metadata live in `templates` and `gmail_connections`. Express serves the existing template and sender workflows. |
| `public` | `campaigns` and `campaign_recipients` store drafts and their ordered recipients. Owner-matched composite foreign keys protect template and sender references. Drafts are valid without a sender at the database boundary. |
| `public` | `campaign_attachments` and `campaign_recipient_attachments` are foundations. Composite foreign keys require the recipient and attachment to share the same campaign. |
| `public` | `profiles`, `user_preferences`, `account_controls`, `template_categories`, `template_favourites`, `template_variables` and `signatures` are foundations. The migrations backfill profiles, seed categories and support suspension checks in Express. |
| `public` | `contacts`, `contact_fields`, `contact_field_values`, `contact_tags`, `contact_tag_members`, `recipient_lists` and `recipient_list_members` are foundations. Composite foreign keys keep joined records within one owner. |
| `private` | `gmail_credentials` holds encrypted OAuth tokens, expiry and scope under a foreign key to sender metadata. `admin_audit_events` is a foundation. |

The 22 application tables have 22 primary keys, 27 validated foreign keys and RLS enabled. The obsolete delivery tables and `job_status` enum were removed. Existing UI workflows cover templates, Gmail sender authorization, campaign drafts and dashboard statistics. The foundation tables precede their feature workflows.

## Roles and routines

Express connects through separate restricted PostgreSQL logins. The application login inherits `bulkmailer_app` and sets the independently verified user ID as a transaction-local value. RLS scopes business rows. The invoker routine `public.create_campaign_draft` uses the same identity to insert the draft and its recipients atomically. The routine reads the transaction setting directly because the hosted administrator cannot grant usage of the provider-owned `auth` schema.

The Gmail writer login inherits `bulkmailer_gmail_writer` and can execute `private.save_gmail_connection`, a fixed-search-path definer routine. The routine atomically saves sender metadata and encrypted credentials. The application login has no private schema access, and the writer has no private table read access. Both roles lack table ownership and BYPASSRLS. The application tables and all three application routines deny direct execution or data access by browser API roles. Provider defaults remain in place. Future migrations must explicitly restrict every new application object.

The migration history records `20261229000100`, `20261229000200`, `20261229000300` and `20261229000400`. `supabase/schema.sql` is a historical baseline fixture used by the tests. [Testing](TESTING.md)
