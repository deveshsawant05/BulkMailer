# Session handoff

BulkMailer is a pre-release app. The development project is on the Phase 4 application schema, and Express owns business persistence through separate application and Gmail credential-writer PostgreSQL logins. Next.js uses Supabase Auth and forwards session tokens from its server-only client to Express. Keep the verified provider CA configured when launching Express. [Project status](PROJECT_STATUS.md), [local setup](../README.md), [database](DATABASE.md), [OpenAPI](../backend/openapi.yaml)

The owner authorized replacement of obsolete application data without a separate backup. The cutover preserved all seven original Auth accounts. The [Phase 4 report](phases/phase-4-completion.md) records the hosted and local checks. [Cutover procedure](phases/phase-4-hosted-cutover.md)

Existing UI workflows cover sign-in, templates, Gmail sender authorization, campaign drafts and dashboard statistics. The new tables are foundations for later work. Follow the [product requirements](PRODUCT_REQUIREMENTS.md), [UI/UX standard](UI_UX.md) and [repository instructions](../AGENTS.md). The [Phase 3 report](phases/phase-3-completion.md) retains evidence for the approved authentication UI, real Auth lifecycle and original landing page. Keep sensitive forms on the native POST path.

The release remains offline. SEC-001 covers Gmail OAuth state, SEC-002 covers template preview isolation and SEC-009 covers Gmail callback logging. The [security register](SECURITY_FINDINGS.md) tracks these and the other release gates. Phase 5, push and deployment need separate owner authorization. [Roadmap](ROADMAP.md)
