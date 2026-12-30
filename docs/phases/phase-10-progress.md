# Phase 10 progress

Phase 10 development delivery is committed locally at `b1ffbc1`. Hosted and controlled live acceptance remain open. The previous Phase 9 acceptance checkpoint is `78c052f`. The MIME and Gmail transport foundation began at `2ce31f2`. [Acceptance report](phase-10-completion.md)

## Delivery workflow

- The campaign review displays the selected sender, intended messages and envelope-address count. Native POST confirmation reruns saved review under a campaign lock and commits the execution, recipient identities, envelopes and composition lock in one transaction. The shared mailbox is exclusive across BulkMailer accounts.
- The publisher leases pending rows and adds bounded batches of opaque message identifiers to EC2 Redis. A separate BullMQ worker calls an authenticated Express operation. The worker reads no PostgreSQL, credential or object-storage configuration.
- Express reuses the personalized renderer, attachment mappings, private object storage, MIME builder and Gmail API transport. It verifies retrieved attachment lengths and content types, checks stored checksums when available and validates actual MIME bytes before submission. Launch review applies the encoded-size estimate. Existing attachments without checksums retain their immutable storage identifier and recorded length and type.
- A durable attempt row authorizes one submission before calling the provider. A lost outcome leaves a submitting row that becomes uncertain. Expired claims before submission become eligible again. A lost queue record is recoverable from PostgreSQL. Uncertain work keeps the durable mailbox reservation until operator resolution.
- A simulated test uses one recipient's personalization and the signed-in account's verified address. Original To, CC and BCC are replaced. The subject uses the [TEST] prefix. Files are excluded unless explicitly selected, and the preview lists the applicable files. Tests have independent progress and usage.
- Progress uses polling and owner-scoped recipient search. A controlled Gmail acceptance is labeled Gmail accepted. The simulation reports synthetic acceptance. Neither represents inbox delivery.
- The controlled Gmail gate binds a durable one-send allowance to an exact campaign, sender and destinations, with fixed synthetic content and no attachments. Express uses the existing OAuth refresh and media upload. Production and unrestricted live sending remain disabled.

## Evidence

| Check | Outcome |
| --- | --- |
| EC2 and private networking | PASS. Running Redis 7.4.11 on the existing EC2 instance. Authenticated SSM tunnel, anonymous Redis denial, out-of-namespace ACL denial, host and local loopback listeners and failed public 6379 probe. |
| EC2 persistence | PASS. An isolated authenticated marker survived Redis container restart. Existing Relay services were preserved. |
| Actual BullMQ and worker | PASS. EC2 Redis handled the isolated worker HTTP contract and the application publication and processing chain with a disposable PostgreSQL database. |
| Database and worker boundary | PASS in disposable PostgreSQL 17. Revalidated launch, duplicate launch, cross-account mailbox exclusion and owner progress isolation passed. Independent connections produced one claim and one submission authorization. |
| Provider safety | PASS with synthetic responses. The controlled fixture used exact addresses, refreshed a synthetic credential, recorded acceptance and resisted repeated execution. Suppression blocked eligibility before authorization. An expired submitting attempt remained uncertain. |
| Hosted database | BLOCKED. Both restricted logins passed verified TLS 1.3 with the project CA. The administrator credential is unavailable, so the migration and authenticated/anonymous PostgREST verification are pending. |
| Actual Gmail and recipient-visible BCC | BLOCKED. Exact owner approval and hosted readiness are pending. The synthetic fixture checked the outbound BCC header and exercised the acceptance path. |
| Release gates | OPEN. Phase 11 quotas, operator resolution of uncertain outcomes, scheduling and continuation are deferred. Phase 12 retains production application deployment and private-network transition. |

See [EC2 Redis](../DELIVERY_REDIS.md), [testing](../TESTING.md), and the [OpenAPI contract](../../backend/openapi.yaml).
