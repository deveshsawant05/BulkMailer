# Session handoff

BulkMailer remains offline for public release. Local Next.js and Express use the development Supabase project and the restricted PostgreSQL pools. Next passes the Supabase session through the server-only API client. Keep verified TLS configured for Express. [Project status](PROJECT_STATUS.md), [local setup](../README.md), [database](DATABASE.md), [OpenAPI](../backend/openapi.yaml)

Phase 5 adds send-only Gmail OAuth, separate owned connections linked to a private shared mailbox, sender verification, reconnection, disconnection, authenticated navigation and sender-free drafts. The temporary Gmail bridge is retired. Gmail OAuth settings are backend-only and require a verified dedicated Google sender client. See the [Phase 5 evidence](phases/phase-5-completion.md) and [security register](SECURITY_FINDINGS.md) for live Google and production acceptance gates.

Phase 5 development acceptance is complete. The owner completed live Google consent. Hosted evidence confirms two Gmail-accepted verifications, one active sender and one locally disconnected sender without credentials. The dedicated sender client shares the existing Google Cloud project with Supabase sign-in. Keep sender disconnection local and review shared-project grants, revocation and production OAuth configuration before release.

Supabase application sign-in, templates, campaign drafts and dashboard data remain on their established paths. Public deployment and push require separate owner authorization. [Roadmap](ROADMAP.md), [UI standard](UI_UX.md)

## Phase 9

Phase 9 adds the resumable preparation wizard, independent draft saves, Gmail sender selection, CC and BCC, owner suppressions, recipient previews and current-evidence review. Phase 9 development acceptance is complete. Hosted development records all three Phase 9 migrations through `20261229000902`. Both restricted direct logins passed verified TLS with the existing project CA in `NODE_EXTRA_CA_CERTS` before Node startup. Hosted role isolation, PostgREST and draft concurrency passed. Phase 10 requires independent delivery-time revalidation and separate implementation authorization. [Phase 9 verification](phases/phase-9-progress.md)

## Phase 8

Phase 8 development acceptance is complete for campaign file uploads, recipient spreadsheet mapping, private reads, quota and cleanup. Hosted Supabase records migration `20261229000800`. Sydney S3, authenticated PostgREST denial and hosted quota concurrency passed. Configure a dedicated maintenance database login before scheduling hosted cleanup. [Phase 8 evidence](phases/phase-8-progress.md) · [Attachment storage](ATTACHMENT_STORAGE.md)

## Phase 7

Phase 7 development acceptance is complete. The recipient library lives at `/recipients`. Campaign detail owns the draft spreadsheet, mappings and personalized previews. Hosted development database migration `20261229000700` is recorded and the fixture accounts were cleaned up. Keep verified TLS and the restricted database logins. Review the [Phase 7 evidence](phases/phase-7-completion.md), including the processing safeguards and remaining suppression decisions. The comprehensive authenticated redesign stays deferred.

## Phase 6

Development Supabase has migration `20261229000600`. The approved Phase 6 work adds owned templates and signatures, six published starters, structured Tiptap and Unlayer persistence, revision-checked saves, and independent campaign snapshots. Phase 7 extends the recipient side of those snapshots.

AWS S3 is the standard object store. Development email images use `bulkmailer-dev-email-images-p6-5a934c` in Sydney and `dy7npubbzvpxh.cloudfront.net` with OAC restricted to `images/*`. Local Express uses the scoped writer profile. Keep the provider CA for restricted PostgreSQL connections. [Storage setup and lifecycle](ARCHITECTURE.md#object-storage), [Phase 6 verification](TESTING.md#phase-6-acceptance), [security register](SECURITY_FINDINGS.md)

Phase 6 development acceptance is complete. The main hardening checkpoint is `b0b2afb`. See the [completion report](phases/phase-6-completion.md) for SEC-002, real PostgreSQL quota and cleanup evidence, the Settings drawer correction, working-tree exceptions and release requirements. The comprehensive authenticated redesign remains deferred. Preserve the uncommitted owner shell and capture files. Phase 7 development work is recorded above.

## Phase 10 complete for development

EC2 Redis is deployed on the existing Sydney instance with loopback SSM. The opt-in producer runs in `backend/`. Start the independent BullMQ consumer from `worker/` with `npm run dev` and its own `.env.local`. Hosted development records `20261229001000`. The owner-approved controlled Gmail submission was durably accepted. Its fixture and process-local live settings were removed. The owner confirmed receipt, personalization, both attachment contents and BCC privacy. [Phase 10 verification](phases/phase-10-completion.md)

## Phase 11 complete for development

Development Supabase records migrations `20261229001100` through `20261229001104`. Express owns scheduling and message authorization. The independent worker uses the existing EC2 Redis tunnel. Production delivery remains paused. [Phase 11 evidence and release gates](phases/phase-11-progress.md)

## Phase 12 local preparation

The owner retained the existing Sydney t3.micro and Vercel Hobby for eligible non-commercial development acceptance. Combined capacity and hosted acceptance remain open. Public commercial release requires a commercially eligible Vercel plan or owner approval to evaluate an eligible alternative host. Express serializes heavy work in deployment. The legacy Vercel signup path returned HTTP 200 anonymously. Verify Hobby eligibility and deployment protection before push. Use the [verification report](phases/phase-12-progress.md) and [grouped activation approval](DEPLOYMENT.md#consolidated-activation-approval).

## Phase 12 restricted AWS activation

Local resource optimization is checkpointed at `80033e8`. Private ECR, AWS OIDC trust, scoped temporary S3 roles and host metadata filtering are active. Both repositories are empty and the publisher has no permissions pending the GitHub environment gate. Retain Relay ingress and Redis data. Combined capacity, deployed isolation and synthetic delivery remain open. See the [activation checkpoint](DEPLOYMENT.md#restricted-aws-activation-checkpoint).

## Phase 12 dashboard checkpoint

The existing Vercel Hobby project uses All Deployments authentication, the frontend root, and a temporary automatic-build pause. GitHub saved the main-only branch rule on the new registry environment. Finish preflight before requesting push authorization. [Dashboard checkpoint](phases/phase-12-progress.md#cloud-activation-dashboard-checkpoint)

## Phase 12 final deployment execution

The authorized GitHub push and initial ECR publishing runs passed through `ff1f490`, and EC2 pulled that revision's backend and worker images by digest. API DNS and trusted HTTPS are active with a temporary 503. Supabase's Free plan has no managed backups. Establish the encrypted recovery export before applying either migration. Keep Gmail sending and Vercel automatic builds paused. [Execution evidence](phases/phase-12-progress.md#final-deployment-execution)

GitHub approved publisher run `53151713281`, and ECR and local inspection verified both `d195690` digests. The encrypted PostgreSQL recovery archive restored in an isolated PostgreSQL 17.12 container. Hosted Supabase now records both Phase 12 migrations. Restricted logins and anonymous PostgREST passed the recorded checks. Keep activation gated on the remaining glibc runtime assessment and protected Hobby acceptance. The API still returns HTTP 503, and the EC2 runtime environment files were absent at inspection. [Published image evidence](phases/phase-12-progress.md#published-replacement-images) · [Hosted recovery evidence](phases/phase-12-progress.md#hosted-recovery-and-forward-migration)

## Phase 12 Trixie evaluation

Node 24.24.0 Alpine 3.25 is the replacement runtime candidate. Both local image scans found zero critical or high findings, and the worker passed bounded shutdown checks. Verify the final immutable ECR digests before activation. The API remains in maintenance, and the Vercel Hobby project has the approved API origin saved. [Alpine and shutdown evidence](phases/phase-12-progress.md#alpine-runtime-and-worker-shutdown)

The Alpine images for `358d0d0` are published, scanned, and running on the existing Sydney instance with the separate synthetic-only worker. Trusted API ingress and the protected Hobby frontend are active. EC2 rollback, reboot and Redis AOF rewrite passed. Restricted workflow acceptance and public-release gates remain open. [Hosted evidence](phases/phase-12-progress.md#hosted-aws-and-protected-frontend-acceptance)

The existing synthetic template contains an inserted CloudFront image in the editor. The exact 5 MiB fixture and the hosted normalized result were matched byte for byte after normalization. A manual save reproduced the validation error. The hosted one-recipient campaign finished with one simulated acceptance and is visible at mobile width. Resume the open grant, campaign record, OAuth, mobile and scheduled cleanup checks listed in the hosted evidence.

## Phase 12 correction handoff

Protected Vercel is Ready on `09ed57e`. The existing managed image saved, reopened, rendered after preview opt-in, and has its own reference in the synthetic mobile draft. Its ready asset row accounts for 137 bytes. EC2 runs `358d0d0`. Migration `20261229001202` adds the image cleanup capability and passed locally. Apply it through the private procedure and provision the two dedicated logins before enabling the timers. The mobile draft and its 37-byte attachment can be reused for the cloud-independence check. The Gmail callback preserved the existing connection and rejected missing state. Resume the open grant, campaign, OAuth, mobile, maintenance and rollback checks in the verification report. [Correction evidence](phases/phase-12-progress.md#template-save-and-maintenance-corrections)

## Phase 12 acceptance recheck

The original Windows DPAPI credential works over verified direct TLS. Migration `20261229001202`, both dedicated cleanup logins and both timers are already active. The previously retained mobile draft has since completed and was archived. Its 37-byte attachment and the original 10 MB fixture are represented in deployed synthetic acceptance records. Reuse those records. The open workflow, maintenance fixture, timeout and rollback checks are listed in the [recheck evidence](phases/phase-12-progress.md#phase-12-acceptance-recheck).

## Phase 12 closure handoff

The hosted maintenance fixture denial was reproduced at the administrator's `SET ROLE` boundary. Actual restricted cleanup sessions passed their behavioral tests. Deployed Express returned the expected admission 503 and recovered. The draft retry correction is `8872c58` and the backend-only publish is awaiting GitHub environment review. Vercel remains on protected `09ed57e` and both EC2 apps on `358d0d0`. After the registry review, follow the rollout order and reuse the current worker digest. The additive migration, corrected backend and corrected protected frontend have yet to be deployed.

The remaining hosted checks need the protected owner session, one fresh Gmail consent flow and the compatible application rollback rehearsal. Reuse existing delivery records and attachments, and use only the minimum additional synthetic work required to observe delivery while local apps are stopped. Preserve the current deployments for rollback. [Open checks and evidence](phases/phase-12-progress.md#definitive-closure-recheck) · [Rollout and rollback](DEPLOYMENT.md#draft-retry-rollout-and-application-rollback) · [Pending environment review](https://github.com/deveshsawant05/BulkMailer/actions/runs/53319869429)
