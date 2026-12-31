# Phase 11 development checkpoint

Phase 11 is in progress. The forward migrations in this checkpoint have been exercised on disposable PostgreSQL 17. Hosted development remains at the Phase 10 checkpoint.

## Quota accounting

PostgreSQL serializes quota authorization by stable Gmail mailbox. Existing reserved attempts and their outcomes supply the ledger. A campaign or test reservation includes the entire To, CC and BCC envelope in a single transaction. Sender verification checks the same authority before recording its existing verification attempt and retains its one-per-mailbox and five-per-owner throttles. A confirmed non-submission releases usage. An unresolved attempt still blocks replay after its charge ages out of the rolling window.

New authorization uses the preceding 24 elapsed hours. Completed delivery attempts use the recorded outcome timestamp. Delivery reservations that have yet to settle are charged conservatively through the authorization lease. Verification attempts retain a one-minute margin over the claim time for the existing refresh and send request. Retained verification records with no stored envelope address use one distinct slot per attempt. BulkMailer has incomplete historical evidence and cannot observe external sends. Synthetic attempts count for synthetic execution only.

The fallback policy caps messages at 500, charges every envelope address as external, and caps external addresses at 3,000 and unique external addresses at 500. The 500-recipient per-message ceiling applies separately. A private operator-set policy can lower limits or permit up to 2,000 messages and 2,000 unique external addresses when mailbox-specific evidence establishes Google's paid limits are in effect. Evidence must identify the mailbox, the active paid entitlement and applicable quota, and account for the trial conversion thresholds and ramp-up period. A domain suffix or hosted-domain claim alone is insufficient. Application and Gmail writer roles cannot change the policy.

Google documents 500 personal Gmail messages, 500 trial and 2,000 eligible paid Workspace messages, and separate API request budgets and recipient limits. Native mail merge has separate limits. The actual Google Cloud project quota configuration remains unverified. [Personal limits](https://support.google.com/mail/answer/22839) · [Workspace limits](https://knowledge.workspace.google.com/admin/gmail/gmail-sending-limits-in-google-workspace) · [API quotas](https://developers.google.com/workspace/gmail/api/guides/quotas)

The existing publisher and claim routine exclude a quota-waiting execution until the first recorded charge can expire. Capacity is then rechecked before the next submission. The stored check time can precede actual eligibility if several charges need to expire. An ambiguous HTTP 429 is held as uncertain. Provider-directed wait handling and bounded safe retries remain open. [Gmail errors](https://developers.google.com/workspace/gmail/api/guides/handle-errors)

## Operator reconciliation

The database operator can call `private.reconcile_delivery(message_id, outcome, provider_id, evidence_reference)` for an uncertain campaign or test attempt after establishing confirmed provider acceptance or non-submission. Acceptance requires the provider message ID. A confirmed non-submission uses outcome `failed` and a null provider ID. Supply a verifiable case reference without copying sensitive contents into the audit table. Application, API and worker roles lack execute permission. The routine records the operator role, evidence, outcome and time atomically. It never queues a new attempt. An acknowledgement without evidence leaves the outcome uncertain. The publisher releases an execution when all outcomes are terminal.

## Verification and remaining scope

- PASS on disposable PostgreSQL 17 for quota boundary expiry, a complete To/CC reservation against prior controlled To/BCC and test usage, rejection of stale claims during quota wait, and audited reconciliation without replay. The existing regression also covered shared mailbox exclusion across owners, duplicate claims, suppression and lost outcome writes.
- PASS for 33 backend tests, compilation, lint and formatting. All provider responses were synthetic.
- BLOCKED for the EC2 integration rerun. The SSM tunnel was closed and the authorized AWS CLI profile reported an expired session.
- UNVERIFIED for hosted migrations, authenticated and anonymous PostgREST denial, Google Cloud project quotas, and signed-in desktop/mobile Phase 11 acceptance.
- OPEN for scheduling and DST, due ordering and grace handling, capacity and lifecycle UI, pause/resume/cancel, reconnect UX, safe retries, provider-directed waits, recovery drafts, archive, notifications, and attachment retention integration.
