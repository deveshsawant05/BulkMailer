# Session handoff

BulkMailer remains offline for public release. Phase 5 sender management runs through Express and the Phase 4 restricted PostgreSQL pools. The development database records migration `20261229000500`. Next supplies the verified user's Supabase session through the server-only API client. Keep the verified provider CA configured for Express. [Project status](PROJECT_STATUS.md), [local setup](../README.md), [database](DATABASE.md), [OpenAPI](../backend/openapi.yaml)

Phase 5 adds send-only Gmail OAuth, separate owned connections linked to a private shared mailbox, sender verification, reconnection, disconnection, authenticated navigation and sender-free drafts. The temporary Gmail bridge is retired. Gmail OAuth settings are backend-only and require a verified dedicated Google sender client. See the [Phase 5 evidence](phases/phase-5-completion.md) and [security register](SECURITY_FINDINGS.md) for live Google and production acceptance gates.

Phase 5 development acceptance is complete. The owner completed live Google consent. Hosted evidence confirms two Gmail-accepted verifications, one active sender and one locally disconnected sender without credentials. The dedicated sender client shares the existing Google Cloud project with Supabase sign-in. Keep sender disconnection local and review shared-project grants, revocation and production OAuth configuration before release.

Supabase application sign-in, templates, campaign drafts and dashboard data remain on their established paths. Public deployment and push require separate owner authorization. [Roadmap](ROADMAP.md), [UI standard](UI_UX.md)

## Phase 6

Development Supabase has migration `20261229000600`. The approved Phase 6 work adds owned templates and signatures, six published starters, structured Tiptap and Unlayer persistence, revision-checked saves, and independent campaign snapshots. Phase 7 remains outside this checkpoint.

AWS S3 is the standard object store. Development email images use `bulkmailer-dev-email-images-p6-5a934c` in Sydney and `dy7npubbzvpxh.cloudfront.net` with OAC restricted to `images/*`. Local Express uses the scoped writer profile. Keep the provider CA for restricted PostgreSQL connections. [Storage setup and lifecycle](ARCHITECTURE.md#object-storage), [Phase 6 verification](TESTING.md#phase-6-acceptance), [security register](SECURITY_FINDINGS.md)

Phase 6 development acceptance is complete. The main hardening checkpoint is `b0b2afb`. See the [completion report](phases/phase-6-completion.md) for SEC-002, real PostgreSQL quota and cleanup evidence, the Settings drawer correction, working-tree exceptions and release requirements. The comprehensive authenticated redesign remains deferred. Preserve the uncommitted owner shell and capture files. Phase 7 requires separate implementation authorization.
