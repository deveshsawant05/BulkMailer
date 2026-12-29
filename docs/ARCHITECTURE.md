# Architecture

## Current application

`frontend/` is a Next.js App Router application. Pages and React components use browser Supabase Auth, route handlers and server actions use a cookie-scoped server client, and [`src/proxy.ts`](../frontend/src/proxy.ts) refreshes sessions and redirects signed-out requests. Server actions verify users and Postgres RLS applies to user-scoped queries. Google application sign-in goes through Supabase and [`/auth/callback`](../frontend/src/app/auth/callback/route.ts).

```mermaid
flowchart LR
  Browser --> Next[Next.js pages, proxy and server actions]
  Browser --> Auth[Supabase Auth]
  Next --> Auth
  Next -. Legacy mode .-> DB[Supabase PostgreSQL with RLS]
  Browser --> Editor[Unlayer editor]
  Next --> Google[Google Gmail authorization]
  Next -->|Server-only bearer and business client| Express[Express API]
  Express --> Auth
  Express -->|Separate application and Gmail writer pools| DB
```

| Current path | Intended migration or review |
| --- | --- |
| Browser Supabase Auth, [cookie-scoped client](../frontend/src/lib/supabase/server.ts), auth route handlers and proxy | Phase 3 applies verified-email checks on protected requests and user-scoped server actions. Supabase Auth remains the identity provider. |
| Direct Supabase data access under existing RLS and grants | Phase 4 establishes the database permissions model and removes browser access that could bypass centralized authorization. |
| [Gmail routes](../frontend/src/app/api/auth/gmail/) exchange sender authorization codes and store encrypted tokens. The [connection list](../frontend/src/app/actions/campaigns.ts) selects account metadata. | Phase 5 migrates sender management and credential access. |
| [Template UI](../frontend/src/components/templates/) and [actions](../frontend/src/app/actions/templates.ts) manage templates and rendered HTML. | Phase 6 migrates template functionality and isolates previews. |
| [Campaign actions](../frontend/src/app/actions/campaigns.ts) prepare recipients and call the draft transaction. | Phases 7–9 address recipients, attachments, and campaigns. |
| [Dashboard actions](../frontend/src/app/actions/dashboard.ts) read counts and recent records. | Move with the related feature and data contracts. Phase 14 expands analytics. |

- [Next config](../frontend/next.config.mjs) validates public Supabase settings before bundling. [Configuration modules](../frontend/src/lib/config/) separate the browser-safe accessor from server-only Gmail settings. See [database behavior](DATABASE.md) and [open security boundaries](SECURITY_FINDINGS.md).

## Express service and frontend client

The standalone backend is an Express 5 modular monolith with strict TypeScript and an independent npm lockfile. It configures separate application and Gmail credential pools when supplied with Phase 4 persistence settings. The application sets verified ownership inside a transaction for RLS. The writer invokes the private credential routine. Termination drains HTTP connections and ends both pools. `/health` reports liveness and `/api/v1/me` returns a verified user ID. [Backend guide](../backend/README.md) and [OpenAPI contract](../backend/openapi.yaml)

The server-only Next client forwards the cookie-scoped session's access token to Express. Express independently calls Supabase Auth `getUser(token)` for protected operations. During Phase 4, `BULKMAILER_EXPRESS_PERSISTENCE=true` activates the business endpoints for templates, campaign drafts and recipients, sender metadata and dashboard data. The Gmail callback also supplies a separate service key to the temporary credential bridge. Enabled routes return controlled errors when the backend fails. Legacy queries are selected only in legacy mode. [Next client](../frontend/src/lib/backend/client.ts) and [cutover runbook](phases/phase-4-hosted-cutover.md)

## Application authentication

Next Server Actions own registration, password login, email-link verification, and recovery. They validate FormData and exact request origin before calling Supabase. Google starts in Supabase using PKCE and a fixed application callback. The callback exchanges only a validated code and limits destinations to explicitly permitted internal routes. Express continues independent bearer verification and returns HTTP 403 when a verified identity lacks a confirmed email. Campaign, dashboard, and template actions independently verify identity through the shared [server helper](../frontend/src/lib/supabase/identity.ts). Their queries remain user-scoped under RLS.

Recovery mail carries a signed application state bound to the requested email and a Supabase token hash. The GET landing stages them in an HttpOnly cookie, then redirects to a clean path. A confirmation action verifies the token with a request-scoped Supabase client. The confirmed email must match the signed state before installing an SSR session. A second short-lived proof binds password reset to that verified user and access token. The app ends refresh sessions with global sign-out after password update. See the [authentication decision](decisions/0003-authentication-boundaries.md) and [release configuration](AUTH_DEPLOYMENT.md).

## Approved future direction

The frontend is intended for Vercel. The Express service will take ownership of migrated business rules, database access, and credentials. EC2 behind Nginx and Docker Compose are the approved deployment direction. Isolated workers will use authenticated backend interfaces. Redis and BullMQ are planned for delivery. Future MCP access is optional. Database permission changes, production proxy topology, worker authentication, and deployment remain later-phase work. See [the Phase 2 decision record](decisions/0002-express-backend-foundation.md).
