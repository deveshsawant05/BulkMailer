# Phase 10 acceptance report

**Verdict. Phase 10 development acceptance is complete.** Hosted migration, security and recovery checks passed. Gmail accepted the one authorized live submission, and the owner confirmed receipt and BCC privacy.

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

## Hosted and live acceptance

Hosted development records `20261229001000`. The administrator used verified TLS with the existing project CA loaded before Node startup. The forward SQL and migration history committed together. The transaction preserved the existing Auth-account and campaign IDs. The application login can launch delivery, the writer login can claim delivery, and each is denied the other operation. Both restricted logins and the API roles lack direct access to the private delivery relations. Anonymous and authenticated PostgREST denied delivery table and Gmail credential reads and delivery claim discovery.

The hosted synthetic run passed with the actual restricted pools, Sydney Redis over SSM, and the compiled root-level worker as a separate process. The fixture exercised stale and duplicate launch, cross-owner progress denial, shared-mailbox exclusion, launched campaign and recipient immutability, concurrent claim and authorization, suppression after launch, queue publication failure, removed-job republication, worker Redis reconnect, duplicate jobs and durable uncertain outcomes. Express retrieved and opened a synthetic sender credential via the dedicated writer boundary and persisted exactly one simulated controlled-provider acceptance. The run used synthetic attachment bytes and removed both fixture accounts and their delivery data. An initial closed tunnel caused a fixture timeout and was restored before the passing run.

The owner approved one Gmail submission to two distinct inboxes under their control. The fixture rendered subject `BulkMailer Phase 10 acceptance` and the two body paragraphs `Hello Sample Recipient,` and `BulkMailer Phase 10 synthetic acceptance message.` It included `acceptance-common.txt` and a mapped `acceptance-sample-recipient.txt`. Express checked the exact rendered content, destinations, attachment roles, metadata and synthetic storage bytes before retrieving a provider credential. The targeted synthetic execution passed with the personalized body, both attachments and one durable submission.

Live launch ran through Express, hosted PostgreSQL, Sydney EC2 Redis, the compiled root-level worker and the authenticated Express delivery endpoint to Gmail. PostgreSQL recorded one accepted attempt with a provider message ID, and campaign progress reported one accepted message. The first setup attempt received HTTP 401 during launch review because its fixture bearer had the wrong format. It ended before launch or submission and the fixture was removed. The accepted run removed its campaign and reverted to the restricted development configuration by shutting down the process-local live settings. The owner confirmed receipt at both destinations, rendered personalization, both attachment contents and the absence of the BCC address from the To recipient's received copy. The test used send-only authorization.

The hosted exercise covered publisher restart, worker Redis reconnect and complete worker process replacement with queued work. An initial attachment probe reused the mailbox held by an uncertain execution and was correctly rejected. A separate fixture proved that missing objects, wrong lengths, invalid content and checksum mismatches each became blocked with zero submission authorizations. Fixture cleanup passed. Launch review uses stored attachment availability and a conservative encoded-size estimate. Express checks retrieved bytes and actual MIME size before submission. Legacy attachments may lack a content checksum. Hosted GitHub Actions execution remains pending the approved CI/CD phase.

Phase 11 retains quotas, operator reconciliation of uncertain submissions, scheduling and continuation. Phase 12 retains production deployment, private networking, production Gmail OAuth and release automation. [Engineering status](phase-10-progress.md) · [Security register](../SECURITY_FINDINGS.md)
