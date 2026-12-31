# Phase 10 acceptance report

**Verdict: open.** Development delivery and EC2 Redis have been exercised with synthetic provider responses. Hosted Supabase acceptance and the owner-approved live Gmail submission are still required.

## Worker package correction

The BullMQ consumer now runs from the independent root-level `worker/` package with its own lockfile, development environment and quality workflow. Express keeps the queue producer, durable publication, authenticated internal API, PostgreSQL and provider operations. Both packages pin BullMQ and ioredis. The worker accepts opaque UUID jobs and receives scoped Redis and HTTP service configuration. [Startup commands](../DELIVERY_REDIS.md#windows-development)

The correction passed worker installation, standalone production build, types, lint, formatting, two worker tests and the dependency audit. Express passed production compilation, lint, formatting and 33 tests. The offline cross-service suite passed 15 tests with two optional PostgreSQL probes skipped.

The new compiled worker, running in a separate process from the Express fixture, consumed real BullMQ jobs through EC2 Redis over SSM. The synthetic fixture passed authentication, input validation, job republication, duplicate protection, recovery after dropping the worker's Redis connections, and graceful shutdown through the signal fixture. This rerun used disposable in-memory PostgreSQL. The earlier PostgreSQL 17 and EC2 infrastructure evidence below still applies.

## Verified

- The existing Sydney EC2 instance hosts Redis 7.4.11 with an authenticated, loopback-only service and EBS-backed AOF. A test key survived a Redis container restart. Anonymous access and an out-of-namespace key request were denied. A public port 6379 connection failed. The same BullMQ worker processed jobs before and after closing and reopening the SSM tunnel. [EC2 configuration and costs](../DELIVERY_REDIS.md)
- Real EC2 Redis, BullMQ, the worker HTTP boundary and PostgreSQL 17 processed a synthetic campaign. The PostgreSQL fixture covered stale confirmation, duplicate launch, ownership, immutable composition, shared-mailbox exclusion, suppression after launch, concurrent claims and submission authorizations, pre-submission expiry and durable uncertainty. A separate failure run covered unavailable publication and removal and republication of an isolated pending job.
- The controlled fixture exercised Express credential retrieval, refresh and submission with synthetic Gmail replies. Its one allowance produced one durable accepted attempt despite duplicate execution. A simulated test used the verified test destination and left campaign delivery progress separate.
- Chromium rendered the signed-in launch review, optional test attachment controls and recipient delivery progress at 1440 px and 390 px. The test verified confirmation, synthetic acceptance and recipient search. Screenshots are retained under `frontend/.test-work/phase-10/`. The screenshots use synthetic campaign and Auth fixtures.

## Regression

| Check | Result |
| --- | --- |
| Backend | PASS, 33 tests, production compilation, lint and formatting. |
| Frontend unit and database | PASS, 17 unit and 7 database tests. |
| Cross-service | PASS, 15 tests. Two optional legacy PostgreSQL probes skipped. The Phase 10 PostgreSQL 17 and EC2 end-to-end probe ran separately. |
| Chromium | 39 passed and one optional live editor test skipped in the full run. Its Phase 10 test exposed a missing confirmation mode field. The corrected Phase 10 flow then passed targeted Chromium runs. |
| Compilation security | PASS, 14 tests across Turbopack and Webpack. |
| Frontend tooling | PASS, production build and type checking. Lint has one existing owner capture-config warning. Full formatting check reports eight existing owner-worktree paths. |
| Supply chain and workflow | PASS, both npm audits reported zero vulnerabilities. Actionlint, Gitleaks history and Phase 10 commit scans, and the Phase 10 Git whitespace check passed. |

## Remaining acceptance

Hosted migration administration requires the owner's private database access. Both restricted direct logins passed verified TLS 1.3 with the project CA. Applying the migration, checking delivery privileges against actual hosted roles and authenticated/anonymous PostgREST, and cleaning up controlled acceptance fixtures remain pending.

The live one-send scenario requires the owner's exact approval for sender and destinations. The proposed fixture uses subject `BulkMailer Phase 10 acceptance`, body `BulkMailer Phase 10 synthetic acceptance message.` and no attachments. No real Gmail request was issued. Recipient-visible BCC privacy remains unverified. The synthetic transport specimen covers only the BCC header sent to Gmail.

Pending acceptance also includes the full hosted restart and attachment failure matrix. Launch review uses stored attachment availability and a conservative encoded-size estimate. The worker checks retrieved bytes and actual MIME size before submission. Legacy attachments may lack a content checksum.

Phase 11 retains quotas, operator reconciliation of uncertain submissions, scheduling and continuation. Phase 12 retains production deployment. [Engineering status](phase-10-progress.md)
