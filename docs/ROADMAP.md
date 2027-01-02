# Roadmap

| Phase | Scope and dependencies |
| --- | --- |
| 0 | Baseline and recovery checkpoints. |
| 1 | Repository structure and engineering foundation. |
| 2 | Centralized backend foundation after Phase 1 review. |
| 3 | Authentication and authorization across the frontend/backend boundary. |
| 4 | Database and data security after identity and ownership contracts are established. |
| 5 | Sender management and Gmail integration. Development acceptance complete. [Phase 5 evidence and release gates](phases/phase-5-completion.md) |
| 6 | Templates and editors, safe previews, campaign snapshots and managed S3 images. Development acceptance complete. [Phase 6 evidence and release gates](phases/phase-6-completion.md) |
| 7 | Reusable recipients, CSV import and export, campaign workbooks and recipient-specific previews. Development acceptance complete. [Phase 7 evidence](phases/phase-7-completion.md) |
| 8 | Campaign attachments and spreadsheet mapping. Development acceptance complete, including hosted migration, private S3, isolation and quota concurrency. |
| 9 | Campaign preparation and management development acceptance is complete. Delivery-time revalidation belongs to Phase 10. [Phase 9 verification](phases/phase-9-progress.md) |
| 10 | Delivery engine and isolated worker after core campaign flows. |
| 11 | Scheduling, quotas, and reliability on top of the delivery engine. Rolling quota and operator reconciliation have a local checkpoint. [Progress](phases/phase-11-progress.md) |
| 12 | Infrastructure and CI/CD deployment once service boundaries and release checks are ready. |
| 13 | Premium Amazon SES functionality and provider-specific controls. |
| 14 | Analytics and observability based on verified delivery data. |
| 15 | Final integration and security review before release. |

See [project status](PROJECT_STATUS.md) for completed work and [security findings](SECURITY_FINDINGS.md) for release blockers. The owner approves each phase and may revise the sequence.

The owner deferred the comprehensive authenticated redesign until major product functionality is implemented. Phases 6 and 7 cover templates, editors, recipients and their campaign integration, guided by the [seven owner references](design/references/README.md) and [UI standard](UI_UX.md).

## Proposed placements for owner review

| Capability | Proposed phase |
| --- | --- |
| Shared authenticated application shell | Included in Phase 5 |
| Profile editing, preferences and password management | Deferred to an approved account-settings scope |
| Profile picture storage | Deferred until storage work is approved |
| Onboarding checklist | Phase 9 |
| Operational notifications | Phases 10-11 |
| Notification centre and preferences | Phase 11 |
| Owner administration and MFA | Before production activation |
| Account deletion and export | Before public release |
| Billing administration | Phase 13 |
| Final retention and cleanup verification | Phase 15 |

Future placements require separate feature approval. The [Phase 4 completion report](phases/phase-4-completion.md) records the hosted database cutover and the accepted persistence boundary.

Phase 10 development delivery uses EC2 Redis through a private SSM tunnel. Gmail accepted the controlled submission, and the owner confirmed receipt and BCC privacy. Phase 11 adds one-time scheduling, mailbox quota continuation, campaign lifecycle controls and operator reconciliation. Production deployment, scheduled maintenance and release automation remain Phase 12 work. Hosted GitHub Actions execution is pending the approved CI/CD phase. [EC2 Redis](DELIVERY_REDIS.md) · [Phase 11 evidence](phases/phase-11-progress.md)

Phase 12 local preparation and the remaining deployment gates are tracked in the [Phase 12 checkpoint](phases/phase-12-progress.md). The owner retained the existing Sydney t3.micro and Vercel Hobby for eligible non-commercial development acceptance. Combined capacity and hosted acceptance remain open. Public commercial release requires a commercially eligible Vercel plan or owner approval to evaluate an eligible alternative host.

Restricted Phase 12 execution advanced through immutable image publication, a verified database recovery export and both hosted forward migrations. Track hosted application acceptance in the [execution evidence](phases/phase-12-progress.md#final-deployment-execution). Apex activation requires separate owner approval.

The next rollout checkpoint is the encrypted Supabase recovery export and verification of the replacement runtime images. [Current execution evidence](phases/phase-12-progress.md#runtime-image-remediation)

## Phase 12 Trixie evaluation

Node 24.24.0 Alpine 3.25 is the replacement runtime candidate. Both local image scans found zero critical or high findings, and the worker passed bounded shutdown checks. Verify the final immutable ECR digests before activation. The API remains in maintenance, and the Vercel Hobby project has the approved API origin saved. [Alpine and shutdown evidence](phases/phase-12-progress.md#alpine-runtime-and-worker-shutdown)

The Alpine images for `358d0d0` are published, scanned, and running on the existing Sydney instance with the separate synthetic-only worker. Trusted API ingress and the protected Hobby frontend are active. EC2 rollback, reboot and Redis AOF rewrite passed. Restricted workflow acceptance and public-release gates remain open. [Hosted evidence](phases/phase-12-progress.md#hosted-aws-and-protected-frontend-acceptance)

Phase 12 remains open after the hosted image and attachment transfers. Complete the remaining restricted workflow and maintenance checks before closing the phase. Public commercial release and apex or www activation remain separately gated.

The managed image save correction passed on the protected frontend deployment. The restricted image cleanup migration passed locally. Hosted cleanup credentials, scheduled maintenance, and remaining hosted workflows still gate Phase 12 closure. [Correction evidence](phases/phase-12-progress.md#template-save-and-maintenance-corrections)

The maintenance migration and both cleanup timers are active in hosted development. Durable synthetic attempt and quota evidence is recorded for the two existing campaigns. Complete the remaining workflow and rollback checks before closing Phase 12. [Recheck evidence](phases/phase-12-progress.md#phase-12-acceptance-recheck)

The hosted maintenance and admission checks are complete. Draft retry recovery and compatibility of the accepted rollback image passed on disposable PostgreSQL. Restricted Phase 12 acceptance remains open pending the corrected protected release, the owner-authenticated acceptance checks and hosted application rollback. Public commercial hosting, live delivery, public registration and apex or www activation retain their separate release gates. [Closure evidence](phases/phase-12-progress.md#definitive-closure-recheck)
