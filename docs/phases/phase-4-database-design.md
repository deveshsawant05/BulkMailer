# Phase 4 database design proposal

**Status** — Approved for local Phase 4 implementation. The [consolidated requirements](../BulkMailer_Product_Requirements.md) define approved product behavior. This document describes the target storage and rollout. See the [implementation checkpoint](phase-4-progress.md) for work completed and verification blockers. Hosted schema, grants and contents are unverified.

## Target table inventory

Use PostgreSQL with UUID entity keys, explicit foreign keys, UTC timestamps and database constraints. Amounts and byte counters use exact integer units once those units are approved. Use relational keys for ownership, references and accounting. JSONB is appropriate for editor documents and sparse, user-defined field values. Application-managed objects and routines default to private access.

| Table | Important columns, keys and relationships | Build |
| --- | --- | --- |
| `auth.users` | Existing UUID identity, registered email, provider identity and sessions. Supabase Auth remains authoritative. | Preserve |
| `profiles` | PK/FK `user_id`, editable first/last names, nullable profile asset FK. Backfill valid existing names and tolerate incomplete provider metadata. | Phase 4 names. Avatar FK with assets. |
| `user_preferences` | PK/FK `user_id`, appearance, optional IANA timezone override, checklist dismissal timestamp, validated notification preferences. Derive checklist completion from actual activity. | Phase 4 appearance, timezone and dismissal. Notification keys later. |
| `account_controls` | PK/FK `user_id`, suspension time and reason, deletion lock time. Owner-controlled state, separate from editable preferences. | Phase 4 suspension primitives. Deletion lock with deletion. |
| `gmail_connections` | Stable ID, owner, verified primary email, display name, optional mailbox FK during migration, disconnect state. Unique owner/mailbox once independently verified. | Phase 4 metadata. Verified mailbox FK and multi-connection cutover in Phase 5. |
| `private.gmail_credentials` | PK/FK connection ID, ciphertext, expiry, scope. Separate from all account and admin metadata reads. | Phase 4 |
| `private.gmail_mailboxes` | Stable verified Google mailbox key, unique globally. Multiple user connections may reference it. Class and quota inputs only after verification. | Phase 5 |
| `private.gmail_quota_entries` | Mailbox FK, unique delivery operation, timestamp, message count, address count and reservation/acceptance outcome. Shared rolling usage across users includes tests and survives reconnect. | Phases 10–11 |
| `managed_senders` | Unique normalized address under the approved managed domain, nullable unique owner FK, allocation and retirement timestamps, optional suspension time/reason. Retired addresses keep a minimal unique identifier. | Phase 13 |
| `reply_to_addresses` | Owner, normalized address, verification timestamp, unique owner/address. Registered verified email can be resolved from Auth. Additional address verification uses expiring, single-use private challenges. | Phase 13 |
| `private.reply_to_challenges` | Reply-To FK, token digest, expiry and consumed timestamp, restricted verifier access. | Phase 13 |
| `template_categories` | Stable key and unique slug. Seed the six approved category labels. | Phase 4 |
| `templates` | ID, nullable owner for shared originals, name, optional description, category FK, editor kind, subject, editable content, rendered body, publication/retirement state for originals. A use or duplicate action copies content into an owned record. | Phase 4 core. Editor payload and publishing workflow in Phase 6. |
| `template_favourites` | PK user/template pair. Only an owned personal template may be favourited. | Phase 4 |
| `template_variables` | PK template/key, required flag and optional text fallback. Canonical double-brace keys. Campaigns copy definitions at selection or refresh. | Phase 4 |
| `signatures` | ID, owner, name and sanitized reusable content contract for both editors. | Phase 4 ownership/name/content storage. Rendering and application in Phase 6. |
| `image_assets` | ID, owner, asset purpose, unique private object locator, content type, bytes and lifecycle. Separate image accounting. | Phase 6 or profile work after asset lifetime rules. |
| `template_images` | PK template/image pair for retention of referenced uploads. Campaign copies need durable references or copied assets, according to asset lifecycle policy. | Phase 6 with image retention path |
| `contacts` | ID, owner, normalized primary email, unique owner/email. | Phase 4 |
| `contact_fields` | Owner, stable field key and label, unique owner/key. | Phase 4 |
| `contact_field_values` | Owned contact/field pair with text value. Composite foreign keys require both records to share an owner and text preserves leading zeros. | Phase 4 |
| `contact_tags` | Owner, normalized label, unique owner/label. | Phase 4 |
| `contact_tag_members` | PK contact/tag pair; both sides share owner. | Phase 4 |
| `recipient_lists` | ID, owner and name. | Phase 4 |
| `recipient_list_members` | PK list/contact pair; both sides share owner. | Phase 4 |
| `campaigns` | ID, owner, name, optional source template, independent subject/body/variable-definition copy, optional Gmail or SES sender and Reply-To, timestamps. A draft can have no sender. Future delivery fields include a single UTC schedule with display timezone, confirmation and freeze timestamps, archive and optional open tracking. Selected signature content joins the frozen copy. | Phase 4 core and nullable Gmail FK. Launch, schedule, SES and tracking fields later. |
| `campaign_recipients` | ID, campaign, stable row order, raw To and textual custom values, draft inclusion, CC/BCC lists as validated text arrays at launch. Contact selection copies values. Keep raw draft data so invalid rows can be fixed. | Phase 4 row model and To/CC/BCC shape. Validation and launch rules in Phases 7–9. |
| `campaign_attachments` | ID, campaign, stable file metadata, explicit common or recipient-specific classification, unique private object locator and measured bytes where available. Add upload state, expiry and deletion metadata with the storage workflow. | Phase 4 ownership and reference shape. Physical storage in Phase 8. |
| `campaign_recipient_attachments` | PK recipient/file pair, campaign FK used to require both sides to belong to the same campaign. Several recipients can reference one file. | Phase 4 |
| `campaign_images` | PK campaign/image pair to protect copied template image references. Shared premade image ownership and copy policy resolved with asset handling. | Phase 6 with image lifecycle |
| `plan_versions` | Immutable versions of a stable plan key. Reference price and included limits, including SES recipient credits, outgoing bytes, storage and retention. New versions change prospective terms. | Phase 13 before billing and plan switches |
| `subscriptions` | User FK, provider reference, subscription state, current entitlement and renewal intent. Keep provider identifiers opaque. | Phase 13 |
| `entitlement_periods` | User, optional subscription FK, plan version, effective bounds and purchased terms where they differ from the catalog. Preserve historical terms through plan changes. | Phase 13 |
| `credit_entries` | Entitlement or top-up grant, expiry where applicable, signed adjustments or consumption and idempotent source reference. Manual adjustments reference audited decisions. | Phase 13 after top-up and allocation rules |
| `ses_usage_entries` | User/period and unique delivery operation, recipient credits and outgoing attachment bytes, reservation and settlement state. No separate mutable balance as another source of truth. | Phase 13 with settlement |
| `campaign_deliveries` | ID, campaign recipient FK, operation key, provider, purpose (campaign or test), current outcome and timestamps. Keep a distinct test operation record and use verified destinations only. | Phase 10 |
| `delivery_attempts` | Delivery FK, attempt number, timestamps, safe result, provider reference and uncertainty state. Unique delivery/attempt number. | Phase 10 |
| `delivery_addresses` | Delivery FK, To/CC/BCC role, restricted address snapshot and independent address outcome when known. Private projections prevent BCC disclosure. | Phase 10 |
| `delivery_events` | Provider and deduplication key, delivery/address FK where known, event type/time and minimal metadata. Derive analytics from these facts and delivery records. | Phases 13–14 |
| `open_events` | Delivery FK, observed time and minimal deduplication metadata if needed. Record only enabled campaigns and aggregate at message level where recipients are indistinguishable. | Phase 14 |
| `notifications` | User, category, safe payload, related entity, read timestamp, creation time and deduplication key where needed. | Notification phase placement |
| `private.recipient_suppressions` | Defined scope, normalized recipient key, reason/source and timestamps. Support provider-required protection. Select tenant or platform scope by the applicable policy. | Before delivery, after scope and opt-out review |
| `private.account_deletion_jobs` | Account reference or opaque cleanup identifier, state, retry checkpoints and timestamps. Keep only data needed to complete cross-service cleanup. | Account deletion phase placement |
| `private.sending_controls` | Unique global or provider key, paused state, change timestamp and reason. Worker coordination implemented through Express. | Delivery phase |
| `private.admin_audit_events` | Actor, action, target reference, reason, timestamp and minimal safe change data. Append-only access. No user-editable admin role. | Phase 4 for foundational controls. Extend with administration. |

Calculate stored usage from live asset metadata and track outgoing attachment usage separately from stored bytes. Calculate dashboard views from authoritative records. Keep Supabase Auth roles and a securely configured, MFA-verified owner identity as the administration boundary.

## Entity relationships

Logical diagrams cover the inventory. Shared categories, mailbox scope, audit targets and provider controls have independent lifecycles.

```mermaid
erDiagram
    direction TB
    AUTH_USERS ||--o| PROFILES : owns
    AUTH_USERS ||--o| USER_PREFERENCES : owns
    AUTH_USERS ||--o| ACCOUNT_CONTROLS : owns
    AUTH_USERS ||--o{ NOTIFICATIONS : receives
    AUTH_USERS o|--o{ ACCOUNT_DELETION_JOBS : requests
```

```mermaid
erDiagram
    direction TB
    AUTH_USERS ||--o{ GMAIL_CONNECTIONS : owns
    GMAIL_MAILBOXES o|--o{ GMAIL_CONNECTIONS : groups
    GMAIL_CONNECTIONS ||--o| GMAIL_CREDENTIALS : authorizes
    GMAIL_MAILBOXES ||--o{ GMAIL_QUOTA_ENTRIES : meters
    AUTH_USERS o|--o| MANAGED_SENDERS : holds
    AUTH_USERS ||--o{ REPLY_TO_ADDRESSES : verifies
    REPLY_TO_ADDRESSES ||--o{ REPLY_TO_CHALLENGES : verifies
```

```mermaid
erDiagram
    direction TB
    AUTH_USERS o|--o{ TEMPLATES : owns
    TEMPLATE_CATEGORIES o|--o{ TEMPLATES : classifies
    TEMPLATES ||--o{ TEMPLATE_FAVOURITES : marks
    TEMPLATES ||--o{ TEMPLATE_VARIABLES : defines
    TEMPLATES ||--o{ TEMPLATE_IMAGES : references
    IMAGE_ASSETS ||--o{ TEMPLATE_IMAGES : protects
    IMAGE_ASSETS o|--o| PROFILES : depicts
    AUTH_USERS ||--o{ IMAGE_ASSETS : owns
    AUTH_USERS ||--o{ SIGNATURES : owns
```

```mermaid
erDiagram
    direction TB
    AUTH_USERS ||--o{ CONTACTS : owns
    AUTH_USERS ||--o{ CONTACT_FIELDS : defines
    AUTH_USERS ||--o{ CONTACT_TAGS : owns
    AUTH_USERS ||--o{ RECIPIENT_LISTS : owns
    CONTACTS ||--o{ CONTACT_FIELD_VALUES : stores
    CONTACT_FIELDS ||--o{ CONTACT_FIELD_VALUES : defines
    CONTACTS ||--o{ CONTACT_TAG_MEMBERS : joins
    CONTACT_TAGS ||--o{ CONTACT_TAG_MEMBERS : joins
    CONTACTS ||--o{ RECIPIENT_LIST_MEMBERS : joins
    RECIPIENT_LISTS ||--o{ RECIPIENT_LIST_MEMBERS : joins
```

```mermaid
erDiagram
    direction TB
    AUTH_USERS ||--o{ CAMPAIGNS : owns
    TEMPLATES o|--o{ CAMPAIGNS : sources
    GMAIL_CONNECTIONS o|--o{ CAMPAIGNS : sends
    MANAGED_SENDERS o|--o{ CAMPAIGNS : sends
    REPLY_TO_ADDRESSES o|--o{ CAMPAIGNS : replies
```

```mermaid
erDiagram
    direction TB
    CAMPAIGNS ||--o{ CAMPAIGN_RECIPIENTS : contains
    CAMPAIGNS ||--o{ CAMPAIGN_ATTACHMENTS : owns
    CAMPAIGNS ||--o{ CAMPAIGN_IMAGES : references
    IMAGE_ASSETS ||--o{ CAMPAIGN_IMAGES : protects
    CAMPAIGN_RECIPIENTS ||--o{ CAMPAIGN_RECIPIENT_ATTACHMENTS : maps
    CAMPAIGN_ATTACHMENTS ||--o{ CAMPAIGN_RECIPIENT_ATTACHMENTS : maps
    CAMPAIGN_RECIPIENTS ||--o{ CAMPAIGN_DELIVERIES : produces
```

```mermaid
erDiagram
    direction TB
    CAMPAIGN_DELIVERIES ||--o{ DELIVERY_ATTEMPTS : retries
    CAMPAIGN_DELIVERIES ||--o{ DELIVERY_ADDRESSES : addresses
    CAMPAIGN_DELIVERIES ||--o{ DELIVERY_EVENTS : reports
    DELIVERY_ADDRESSES o|--o{ DELIVERY_EVENTS : identifies
    CAMPAIGN_DELIVERIES ||--o{ OPEN_EVENTS : observes
```

```mermaid
erDiagram
    direction TB
    AUTH_USERS ||--o{ SUBSCRIPTIONS : holds
    AUTH_USERS ||--o{ ENTITLEMENT_PERIODS : receives
    SUBSCRIPTIONS o|--o{ ENTITLEMENT_PERIODS : funds
    PLAN_VERSIONS ||--o{ ENTITLEMENT_PERIODS : specifies
    ENTITLEMENT_PERIODS ||--o{ CREDIT_ENTRIES : accounts
    ENTITLEMENT_PERIODS ||--o{ SES_USAGE_ENTRIES : settles
    CAMPAIGN_DELIVERIES ||--o| SES_USAGE_ENTRIES : meters
```

The emergency controls and suppression checks apply at send time. The admin audit uses explicit action and opaque target references so retiring or deleting a target does not erase authorized audit history. Preference-only appearance and navigation choices require no dashboard layout records.

## Requirements-to-schema mapping

| Approved component | Target persistence |
| --- | --- |
| 1. Authentication | Supabase Auth retains credentials, verified identity and sessions. Profiles tolerate incomplete provider metadata. |
| 2. Onboarding | Checklist dismissal in preferences. Derive progress from senders, templates, recipients and campaigns. Sender remains optional for drafts. |
| 3. Profile and settings | Profile, image asset and preferences. Security remains in Auth. Plan and account data come from their own records. |
| 4. Dashboard and navigation | Query campaign, sender, usage and outcome data. Notifications feed the centre. Preserve the approved shell. |
| 5. Sender management | Owned Gmail connections, private credentials and shared mailbox identity. Global quota and exclusivity by mailbox. |
| 6. Templates | Shared published originals, owned copies, categories, favourites and independent campaign content. |
| 7. Editors | Editor-specific payload and rendered content, image references, signatures and variable definitions. |
| 8. Recipients | Owned contacts, fields, tags and list memberships. Copy data into campaign rows. |
| 9. Personalization and spreadsheet | Template variable keys and fallbacks, independent campaign definitions and editable text row values. |
| 10. Attachments | Campaign-specific S3 metadata and many-to-many row mappings. Common files are included by classification. |
| 11. Campaign creation | Editable draft snapshot, optional sender, sortable recipient rows, To/CC/BCC and stable file IDs. |
| 12. Preview and test | Render the campaign copy and selected row. Persist tests as delivery operations that consume applicable quota and use only verified test destinations. |
| 13. Scheduling and delivery | One campaign schedule, deterministic eligibility order, mailbox-scoped claims and durable delivery/reservation records. |
| 14. Monitoring and controls | Separate campaign lifecycle, message processing and address outcomes. Keep attempts and archival state. |
| 15. Analytics and reporting | Delivery and address facts, provider event support and opt-in open events. Derive aggregates. |
| 16. Subscriptions, quotas and pricing | Versioned plan terms and entitlements, credit entries, independent Gmail accounting and SES settlement. |
| 17. Premium sender identities | Permanent managed address namespace, one allocated address per account and additional verified Reply-To records. |
| 18. Notifications | Notification rows with read state and category preferences; essential notices bypass opt-outs. |
| 19. Storage, retention and deletion | Asset metadata, expiration, account locks and cleanup jobs, backed by separate S3 operations and policy-driven retention. |
| 20. Administration and abuse | Owner-only service authorization, account and sender controls, provider/global emergency pause, suppression and append-only audit. |

## Constraints and transactions

- Keep same-owner relationships explicit for contacts, tags, lists, campaign sources and sender choices. Use composite keys for campaign attachment mappings. Shared originals are readable only when published and writable only through owner administration. A campaign copy remains valid after its source is deleted.
- Require at most one sender for a draft, exactly one eligible sender at confirmation, and the appropriate verified Reply-To for that provider. Support the registered verified email through Auth. Preserve Gmail connection IDs on disconnect and retire used SES addresses without reuse. Check managed address availability before payment and claim it atomically after verified payment. Resolve the checkout race policy in Phase 13.
- Keep ordered draft rows even when invalid. Require uniqueness of the included, normalized primary To addresses at confirmation while allowing repeated CC/BCC across distinct messages. Validate and deduplicate within each message. Keep raw source text and immutable confirmed mappings. Protect edits to children and content together with the campaign state in one transaction. Scheduled campaigns return to draft before editing and require reconfirmation. Sending freezes the launch copy and recipient/file mappings.
- Claim eligible campaigns atomically in deterministic eligible-start order, with stable ID ties and a mailbox-level exclusivity constraint. Reserve and settle quota or credits using unique operation keys and a transaction per transition. Release confirmed pre-acceptance failures and retain uncertain outcomes for reconciliation. Count message and envelope address totals separately. Keep the accepted-byte meter and actual stored bytes separate.
- Index `(user_id, updated_at, id)` for recent templates and campaigns, `(campaign_id, row_index)` for ordered rows, membership reverse lookups, and referencing keys used by cascades, joins and same-owner checks. Add a due-work index by eligibility time with an ID tie in the delivery phase, mailbox/time for rolling quota, entitlement/operation for settlement, campaign/status for delivery reporting, and user/read state/time for notifications. Use existing unique indexes for lookup where they fit. Add search or JSONB indexes only after checking query plans.

## Security and retention

Next.js retains authentication and acts as the BFF. Express verifies the Supabase bearer through `getUser()`, checks confirmed identity, account controls and per-operation ownership, then sets transaction-local identity for RLS. Its routine database role is a non-owner without `BYPASSRLS`; migration and credential capabilities are separate. Revoke browser roles' table and routine access for migrated business paths and review existing/default ACLs. Keep explicit DTOs and safe logs. The future worker uses authenticated backend operations.

For SEC-003, move encrypted credentials out of `gmail_connections`, withdraw browser reads and writes, and give only the narrow callback capability permission to persist them. The temporary server-to-server callback bridge must authenticate the calling service and verify the user's identity. The normal Express user role, browser, administration and worker cannot read token values. Phase 5 owns OAuth-state binding, mailbox verification, send-only grant changes and safe revocation. Keep this release blocker open until verified.

Admin access requires secure owner identity configuration and verified MFA. Standard admin views exclude customer content and secrets. Suspension, emergency stops, entitlement adjustments and library changes have auditable mutations. Delivery checks account, sender, provider and global controls before claiming work and again before sending. Minimize stored suppression and open-event data. For historical reports distinguish unknown from zero, and preserve BCC privacy.

Keep private object authorization tied to owner and campaign. Retention starts from terminal completion for completed/cancelled attachments under the approved plan terms. Protect eligible scheduled/sending work, warn before expiry, remove bytes via a retriable operation and record expiry without leaving a usable link. Retain ordinary notifications for 90 days. Treat plan-version terms as historical inputs. On deletion, lock access and sending, disable renewal, cancel eligible outstanding work, purge application data and storage, retire SES address and handle shared Gmail grants safely. Apply separately approved billing, legal, audit and backup retention limits. Schema cascades alone cannot complete provider or object cleanup.

## Phase 4 implementation proposal

1. **Migrate the core.** Keep template, campaign, connection, recipient and attachment IDs. Preserve Unlayer content and template copies. Relax the mandatory Gmail sender on drafts, remove sender deletion's cascade to campaign history and move credential columns, expiry and scopes to the private table. Keep the legacy one-connection callback behavior during cutover. Migrate each old recipient attachment FK to the join after checking both campaign IDs; stop on inconsistent rows. Preserve legacy campaign description and count fields for compatibility, then retire them once callers and authoritative replacements are verified. Preserve historic states during migration and defer the new state machine.
2. **Create stable schema-only foundations.** Add profiles and basic preferences, account controls and their audit base, shared template/category/favourite/variable storage, signatures, contacts/fields/tags/lists and joins, plus campaign-owned draft recipient, CC/BCC and attachment mapping structures. Seed only approved category taxonomy. Leave account settings, onboarding workflows, premade publishing, editors, recipient imports, spreadsheet UI and S3 operations to their own phases. Do not install placeholder tables for the deferred inventory.
3. **Cut existing persistence over to Express.** Keep existing Next page and action entry points, app authentication and UI. Replace direct browser template loading with a server-backed call. Port existing template, campaign and dashboard reads/writes and sender metadata. Provide only the narrow internal credential-write bridge required to keep the existing Gmail callback working. Make draft creation and any retained recipient replacement atomic and introduce strict request/response contracts. Tighten data grants once all replacement paths are verified. Keep delivery paused.

The phased work in the inventory keeps mailbox verification in Phase 5, editor and asset contracts in Phases 6–8, workflow/launch in Phase 9, delivery and quota behavior in Phases 10–11, SES/billing in Phase 13 and observability in Phase 14. Explicitly schedule account settings, deletion, administration and notifications before implementing their workflows. No new user-facing workflow, dependency, hosted change or deployment is authorized by this proposal.

## Migrations and verification

Baseline the checked-in one-time schema in the versioned migration path. Exercise a fresh install from migrations and an upgrade from a representative populated legacy schema. Check catalog drift before adopting the baseline on any existing project. Copy and validate references and ciphertext before removing old paths. Use transactional change sets where possible, a tested rollback/forward-repair plan for the cutover, and separate authorization for any existing or hosted database. Preserve IDs and do not assume the reported empty database is empty.

Run the existing frontend, database, Auth, backend and contract suites plus separately approved PostgREST access checks against hosted Supabase. Verify anonymous, authenticated, application, credential and migration roles; owner and cross-owner writes; no ciphertext through API, RPC, logs or projections; isolated pooled identity; same-campaign attachment constraints; no data loss on rollback or retries; correct sender-free drafts; and legacy workflow parity at the normal UI entry points. Test both populated upgrade and fresh install, including incompatible legacy rows. Future phase gates cover concurrent mailbox claims, uncertain sends, credits, asset expiry and deletion. The prior read-only assessment passed 16 unit and four disposable PostgreSQL tests. This target has not been implemented or runtime-tested.

## Owner decisions

- The Phase 4 schema-only group, Express cutover and temporary server-only credential bridge are approved. Full Gmail OAuth remediation stays in Phase 5.
- Review the [proposed phase placements](../ROADMAP.md#proposed-placements-for-owner-review) for account settings, onboarding, account deletion, notifications and owner administration. Their runtime implementation requires separate phase approval.
- Preserve the baseline's explicitly open decisions for the owning phase. They affect mailbox eligibility and an exact recipient-credit policy, launch/queue/retry rules, numeric/file byte limits and asset lifetime, top-up settlement and managed-address claim races, and suppression, tracking and long-term retention policies. No new product decision in those areas is required to approve the Phase 4 core.
