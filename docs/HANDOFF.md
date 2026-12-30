# Session handoff

BulkMailer remains offline for public release. Phase 5 sender management runs through Express and the Phase 4 restricted PostgreSQL pools. The development database records migration `20261229000500`. Next supplies the verified user's Supabase session through the server-only API client. Keep the verified provider CA configured for Express. [Project status](PROJECT_STATUS.md), [local setup](../README.md), [database](DATABASE.md), [OpenAPI](../backend/openapi.yaml)

Phase 5 adds send-only Gmail OAuth, separate owned connections linked to a private shared mailbox, sender verification, reconnection, disconnection, authenticated navigation and sender-free drafts. The temporary Gmail bridge is retired. Gmail OAuth settings are backend-only and require a verified dedicated Google sender client. See the [Phase 5 evidence](phases/phase-5-completion.md) and [security register](SECURITY_FINDINGS.md) for live Google and production acceptance gates.

Live acceptance is blocked. The existing BulkMailer Google Cloud project is External and In production, with publishing status shared across its sender and Supabase sign-in clients. The owner directed that no new project be created. Resolve the Testing audience requirement before starting owner consent or confirming a verification destination.

Supabase application sign-in, templates, campaign drafts and dashboard data remain on their established paths. Phase 6, public deployment and push need separate owner authorization. [Roadmap](ROADMAP.md), [UI standard](UI_UX.md)
