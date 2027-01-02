# Project status

BulkMailer is a pre-release app for preparing personalized email campaigns. Hosted access is owner-only and hosted delivery is synthetic. Public release remains closed.

| Area | Status |
| --- | --- |
| Campaign management | Phase 9 development acceptance is complete, including hosted ownership, restricted roles, PostgREST denial and concurrent saves. [Phase 9 verification](phases/phase-9-progress.md) |
| Campaign attachments | Phase 8 development acceptance is complete. Private Sydney S3, spreadsheet mapping, hosted isolation and quota concurrency passed. Development Supabase records migration `20261229000800`. [Phase 8 evidence](phases/phase-8-progress.md) |
| Repository and tooling | Independent npm packages for Next.js in `frontend/`, Express in `backend/`, and BullMQ consumption in `worker/`. New TypeScript modules use strict checks. |
| Recipients and personalization | Phase 7 development acceptance is complete for owned contacts, lists, tags, custom fields, CSV workflows and independent draft workbooks. Development Supabase records migration `20261229000700`. [Phase 7 evidence](phases/phase-7-completion.md) |
| Templates and campaign drafts | Phase 6 development acceptance is complete. The development database has the Phase 6 migration. [Phase 6 evidence](phases/phase-6-completion.md) |
| Sign-in and Gmail connection | Phase 3 implements email registration, password sign-in, Google PKCE, link-based signup verification and recovery, and local/global logout. Phase 5 implements separate Gmail sender authorization, verification and owned connection management. Follow the [security register](SECURITY_FINDINGS.md) for hosted verification and release gaps. |
| Analytics and delivery | Phase 10 development acceptance is complete, including hosted recovery and controlled Gmail delivery. Phase 11 adds scheduling, shared-mailbox quotas, lifecycle, recovery and notifications. Hosted development records the Phase 11 migrations. Full analytics remains pending. [Phase 11 evidence](phases/phase-11-progress.md) |
| Engineering foundation | Phase 1 local implementation complete. Hosted CI verification is pending. |
| Backend | Express is the sole business persistence authority. Development uses versioned migrations through Phase 10 and two verified, restricted runtime logins. [Phase 4 evidence](phases/phase-4-completion.md) |
| Workers | Separate local BullMQ worker with EC2 Redis over SSM. [Redis setup](DELIVERY_REDIS.md) |

The owner must verify the real Supabase key class, configure the local environment privately, and arrange authorized hosted verification. Before approving any push, review Vercel's production-branch linkage and automatic deployment settings. A future approved deployment will use `frontend/` as its root and keep the authorized callback URLs. The release blockers in the security register take priority over public deployment.

## Phase 1 verification

- Local quality gates use `npm ci`, `npm run lint`, `npm run typecheck`, and `npm run format:check`. The automated suite contains four unit tests, four disposable PostgreSQL tests, 19 Chromium tests, and 12 compilation security tests. Browser checks include six public routes, ten protected redirects, and five static assets. The browser suite runs a production build with synthetic public configuration.
- The suite passed on Windows and in a disposable Debian Bookworm container using Node.js 24.15.0 and npm 11.12.1. The Linux run confirms local cross-platform behavior. GitHub-hosted Ubuntu execution remains unverified.
- The PostgreSQL 17 Docker probe also applied the unchanged schema and verified signed-in draft creation, rollback on duplicate recipients, and cross-account denial. No hosted database was used.
- Fresh `npm audit --audit-level=high` reported zero vulnerabilities. `actionlint` passed for both workflows, and the redacted Gitleaks history scan found no unapproved matches after the two [specific exceptions](../.gitleaksignore).
- The type checker uses strict settings for TypeScript. The codebase still includes 67 JS/JSX application modules outside global JavaScript checking. The [technical debt register](TECHNICAL_DEBT.md) tracks incremental follow-up.

Recovery starts at `c0d0cb3` and the later local checkpoints. Review intervening commits and use targeted reverts or selective path restoration after preserving later work. No remote push, deployment, credential changes, or hosted testing occurred during this phase.

## Phase 2 boundary

Phase 2 starts from `5f208bc`. The backend and the Next.js client communicate in isolated tests with synthetic session and Auth fixtures. The [completion report](phases/phase-2-completion.md) records the Windows and isolated Linux results, checkpoints, and remaining release gates.

## Phase 3 boundary

Protected application actions independently require verified email under the existing user-scoped access and RLS. Express independently checks bearer identity. Auth forms submit through native Server Action POSTs and share the landing page's Montserrat theme. The database schema and unrelated feature implementations were preserved. See the [Phase 3 report](phases/phase-3-completion.md) for test evidence and the [auth configuration guide](AUTH_DEPLOYMENT.md) for pre-release owner actions. Phase 4 requires separate approval.

Final Phase 3 owner-approved UI and workflow verification completed on 2026-12-29. The [completion report](phases/phase-3-completion.md) records the approved hosted-account evidence, the isolated 38-pixel arrow raster difference and unresolved release requirements. The only UI addition after approval is the owner-requested Forgot Password left brand card. Public release remains unauthorized.

## Phase 4 boundary

The development database now has 22 application tables. The cutover preserved the seven original Auth accounts and removed obsolete delivery tables. The local Next.js and Express apps use real restricted PostgreSQL pools over verified TLS. Application fixtures and test accounts were removed after live acceptance. See the [completion report](phases/phase-4-completion.md) for hosted and local results. The new table foundations precede the corresponding user-facing features. Phase 5 and public deployment require separate authorization.

## Phase 5 boundary

Phase 5 is complete for development. It adds send-only Gmail sender management, shared mailbox identity, local disconnection, explicit verification, a compact authenticated shell and sender-free drafting. The owner completed live Google authorization, and hosted read-only checks found two distinct mailboxes with Gmail-accepted verification records, one active sender and one locally disconnected sender. Hosted isolation and regression evidence were retained. Public release remains gated by Google OAuth and production security requirements. [Phase 5 evidence](phases/phase-5-completion.md)

Campaign sending remains paused by default. [Phase 10 progress](phases/phase-10-progress.md)

Phase 10 development delivery is behind opt-in configuration. The existing EC2 instance hosts Redis. Hosted development records migration `20261229001000`. Gmail accepted the single owner-approved submission and PostgreSQL recorded acceptance. The owner confirmed both received copies, personalization, attachment contents and recipient-visible BCC privacy. Hosted GitHub Actions execution stays pending until the approved CI/CD phase. [Phase 10 acceptance](phases/phase-10-completion.md)

## Phase 12 local preparation

The owner retained the existing Sydney t3.micro and Vercel Hobby for eligible non-commercial development acceptance. Combined capacity and hosted acceptance remain open. Public commercial release requires a commercially eligible Vercel plan or owner approval to evaluate an eligible alternative host. Direct file transfers and durable execution isolation passed locally. Connect the apex only after restricted hosted acceptance. [Phase 12 verification](phases/phase-12-progress.md)

## Phase 12 AWS activation status

The authorized initial push, hosted Compose validation correction and runtime package updates are on remote `main`. Vercel anonymous protection, scoped AWS publishing, API DNS and trusted HTTPS passed. The API serves a temporary 503. Hosted migrations, application deployment, runtime acceptance and combined t3.micro capacity remain open. [Phase 12 evidence](phases/phase-12-progress.md#final-deployment-execution)

The approved publisher produced both immutable replacement images, and the encrypted database recovery export passed an isolated restore. Supabase records migrations `20261229001200` and `20261229001201`. The remaining glibc runtime assessment and restricted application deployment are open. [Phase 12 recovery and migration evidence](phases/phase-12-progress.md#hosted-recovery-and-forward-migration)

## Phase 12 Trixie evaluation

Node 24.24.0 Alpine 3.25 is the replacement runtime candidate. Both local image scans found zero critical or high findings, and the worker passed bounded shutdown checks. Verify the final immutable ECR digests before activation. The API remains in maintenance, and the Vercel Hobby project has the approved API origin saved. [Alpine and shutdown evidence](phases/phase-12-progress.md#alpine-runtime-and-worker-shutdown)

The Alpine images for `358d0d0` are published, scanned, and running on the existing Sydney instance with the separate synthetic-only worker. Trusted API ingress and the protected Hobby frontend are active. EC2 rollback, reboot and Redis AOF rewrite passed. Restricted workflow acceptance and public-release gates remain open. [Hosted evidence](phases/phase-12-progress.md#hosted-aws-and-protected-frontend-acceptance)

Restricted hosted transfers passed for the 10,000,000-byte attachment and the normalized 5 MiB image fixture. The hosted one-recipient campaign finished with one simulated acceptance. Image quota accounting, the template save defect, and the remaining hosted checks keep Phase 12 open.

The protected frontend at `09ed57e` saves and reloads the existing synthetic image into the standard editor. Hosted asset accounting and the independent campaign snapshot passed. The image cleanup capability is ready in `20261229001202`. Dedicated hosted credentials, scheduled cleanup and the remaining acceptance checks keep Phase 12 open. [Correction evidence](phases/phase-12-progress.md#template-save-and-maintenance-corrections)

The direct hosted recheck confirms the image cleanup migration, two restricted maintenance logins and timer-triggered runs for both cleanup services. Both synthetic campaign attempts and final aggregates passed inspection. The remaining hosted workflow, recovery and automation checks keep Phase 12 open. [Recheck evidence](phases/phase-12-progress.md#phase-12-acceptance-recheck)

Phase 12 restricted development acceptance is complete. The protected frontend and EC2 backend run `8872c58`, the worker remains on `358d0d0`, and Supabase records `20261229001203`. Hosted draft retry, transfer security, mobile lifecycle, cloud-independent synthetic delivery, fresh Gmail credential persistence and application rollback all have recorded evidence. Public registration and real submission remain disabled. [Final restricted verification](phases/phase-12-progress.md#final-restricted-development-acceptance)
