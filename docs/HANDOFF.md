# Session handoff

BulkMailer remains offline for public release. Phase 5 sender management runs through Express and the Phase 4 restricted PostgreSQL pools. The development database records migration `20261229000500`. Next supplies the verified user's Supabase session through the server-only API client. Keep the verified provider CA configured for Express. [Project status](PROJECT_STATUS.md), [local setup](../README.md), [database](DATABASE.md), [OpenAPI](../backend/openapi.yaml)

Phase 5 adds send-only Gmail OAuth, separate owned connections linked to a private shared mailbox, sender verification, reconnection, disconnection, authenticated navigation and sender-free drafts. The temporary Gmail bridge is retired. Gmail OAuth settings are backend-only and require a verified dedicated Google sender client. See the [Phase 5 evidence](phases/phase-5-completion.md) and [security register](SECURITY_FINDINGS.md) for live Google and production acceptance gates.

Phase 5 development acceptance is complete. The owner completed live Google consent. Hosted evidence confirms two Gmail-accepted verifications, one active sender and one locally disconnected sender without credentials. The dedicated sender client shares the existing Google Cloud project with Supabase sign-in. Keep sender disconnection local and review shared-project grants, revocation and production OAuth configuration before release.

Supabase application sign-in, templates, campaign drafts and dashboard data remain on their established paths. Phase 6, public deployment and push need separate owner authorization. [Roadmap](ROADMAP.md), [UI standard](UI_UX.md)
