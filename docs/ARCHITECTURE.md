# Architecture

## Current application

`frontend/` is a Next.js App Router application. Route handlers and server actions use a cookie-scoped Supabase Auth client. [`src/proxy.ts`](../frontend/src/proxy.ts) refreshes sessions and redirects signed-out requests. Next server actions call Express for business data. Express verifies user identity independently and PostgreSQL RLS scopes queries to that identity. Google application sign-in goes through Supabase and [`/auth/callback`](../frontend/src/app/auth/callback/route.ts).

```mermaid
flowchart LR
  Browser --> Next[Next.js pages, proxy and server actions]
  Browser --> Auth[Supabase Auth]
  Next --> Auth
  Browser --> Editor[Unlayer editor]
  Browser --> Google[Google Gmail authorization]
  Express --> Google
  Next -->|Server-only bearer and business client| Express[Express API]
  Express --> Auth
  Express -->|Separate application and Gmail writer pools| DB
```

| Current path | Intended migration or review |
| --- | --- |
| Browser Supabase Auth, [cookie-scoped client](../frontend/src/lib/supabase/server.ts), auth route handlers and proxy | Phase 3 applies verified-email checks on protected requests and user-scoped server actions. Supabase Auth remains the identity provider. |
| Express owns application data access under restricted PostgreSQL roles and RLS | Phase 4 verifies the hosted permissions model and withdraws browser-role application access. |
| The [Next Gmail BFF](../frontend/src/app/api/auth/gmail/) handles browser redirects and native POSTs. [Express Gmail](../backend/src/modules/gmail/) owns state, identity validation, token exchange and refresh, verification and authorization changes. | Phase 5 implementation. The API exposes only owned connection metadata. |
| [Template UI](../frontend/src/components/templates/) and [actions](../frontend/src/app/actions/templates.ts) manage templates and rendered HTML. | Phase 6 migrates template functionality and isolates previews. |
| [Recipient actions](../frontend/src/app/actions/recipients.ts) and [campaign actions](../frontend/src/app/actions/campaigns.ts) call Express for reusable contacts and independent draft workbooks. | Phase 7 implements recipients and personalization. Attachments and campaign review follow in Phases 8 and 9. |
| [Dashboard actions](../frontend/src/app/actions/dashboard.ts) obtain counts and recent records from Express. | Phase 14 expands analytics. |

- [Next config](../frontend/next.config.mjs) validates public Supabase settings before bundling. [Configuration modules](../frontend/src/lib/config/) separate the browser-safe accessor from server-only Gmail settings. See [database behavior](DATABASE.md) and [open security boundaries](SECURITY_FINDINGS.md).

## Express service and frontend client

The standalone backend is an Express 5 modular monolith with strict TypeScript and an independent npm lockfile. It configures separate application and Gmail credential pools when supplied with Phase 4 persistence settings. The application sets verified ownership inside a transaction for RLS. The Gmail role invokes narrowly scoped private routines for authorization attempts, owned credentials and verification accounting. Termination drains HTTP connections and ends both pools. `/health` reports liveness and `/api/v1/me` returns a verified user ID. [Backend guide](../backend/README.md) and [OpenAPI contract](../backend/openapi.yaml)

The server-only Next client forwards the cookie-scoped session's access token to Express. Express independently calls Supabase Auth `getUser(token)` for protected operations. Templates, campaign drafts and recipients, sender metadata and dashboard queries use this path exclusively. Express consumes one-use OAuth state for the verified Supabase session before calling Google. The Gmail integration encrypts refresh tokens before persistence and refreshes access tokens on demand. The browser BFF never receives Gmail credentials. Business operations return controlled errors when Express is unavailable. [Next client](../frontend/src/lib/backend/client.ts) and [Phase 5 evidence](phases/phase-5-completion.md)

## Application authentication

Next Server Actions own registration, password login, email-link verification, and recovery. They validate FormData and exact request origin before calling Supabase. Google starts in Supabase using PKCE and a fixed application callback. The callback exchanges only a validated code and limits destinations to explicitly permitted internal routes. Express verifies the bearer token on data requests and returns HTTP 403 when a verified identity lacks a confirmed email. Campaign, dashboard and template queries run with a transaction-local identity under RLS.

Recovery mail carries a signed application state bound to the requested email and a Supabase token hash. The GET landing stages them in an HttpOnly cookie, then redirects to a clean path. A confirmation action verifies the token with a request-scoped Supabase client. The confirmed email must match the signed state before installing an SSR session. A second short-lived proof binds password reset to that verified user and access token. The app ends refresh sessions with global sign-out after password update. See the [authentication decision](decisions/0003-authentication-boundaries.md) and [release configuration](AUTH_DEPLOYMENT.md).

## Recipients and personalization

The authenticated recipient page and campaign workbook call Next server actions. Express validates all writes and resolves contact and list IDs using the caller's identity. CSV and tab-delimited paste share a bounded parser and the same contact or campaign validation. Imports stay in memory. Contact export keeps search terms in the server action request body and generates a fixed-name CSV download. Campaign export uses an authenticated BFF route.

Draft snapshots retain independent string data and template mappings. Autosave submits a revision-checked transaction. The recipient preview reads the persisted row and the current independent template snapshot and calls the existing context-aware renderer. The browser displays sanitized HTML in the Phase 6 sandboxed iframe with only the configured managed image origin allowed by default.

## Application layout

The permanent repository layout has three independent npm applications at the root. `frontend/` runs Next.js, `backend/` runs Express and owns authoritative business operations, and `worker/` runs the BullMQ consumer. Each owns its dependencies, environment, build and executable. The worker consumes opaque UUIDs and uses the authenticated internal Express API. Keep the consumer out of Express and keep other applications’ source, build artifacts and private credentials out of the worker package.

## Approved future direction

The frontend is intended for Vercel. The Express service will take ownership of migrated business rules, database access, and credentials. EC2 behind Nginx and Docker Compose are the approved deployment direction. Isolated workers will use authenticated backend interfaces. Redis and BullMQ provide development delivery through EC2 and a separate local worker.

Future MCP access is optional. Production proxy topology and deployment remain later-phase work. See [the Phase 2 decision record](decisions/0002-express-backend-foundation.md).

## Object storage

AWS S3 is the standard application object store. Supabase continues to provide Auth and PostgreSQL. Email images are delivered over HTTPS through CloudFront OAC from a private S3 bucket with Block Public Access, bucket-owner-enforced ownership and SSE-S3. Anyone with a delivery URL can view the image. Campaign attachments use a distinct private bucket with Express-authorized backend-mediated reads. [Attachment storage configuration](ATTACHMENT_STORAGE.md)

Development uses `bulkmailer-dev-email-images-p6-5a934c` in `ap-southeast-2` and `https://dy7npubbzvpxh.cloudfront.net`. The bucket policy permits only this distribution to read `images/*`. CloudFront serves GET and HEAD and redirects HTTP to HTTPS. No WAF or Origin Shield was added. The development profile `bulkmailer-dev-images` assumes the image writer role from the owner�s authorized AWS login. The AWS SDK uses the standard credential chain. Run a separate `bulkmailer-dev-image-cleanup` profile for cleanup. Future EC2 uses an instance role scoped to the same operations and image prefix.

Express validates PNG or JPEG, normalizes with metadata removed, caps uploads at 5 MiB and uses a transactional reservation against 50 MiB per account. Objects have random immutable keys. References derive from saved content and template snapshot operations. A failed or interrupted write retains a database reservation until cleanup can retry it. Run `npm run images:cleanup` in `backend/` with the cleanup profile and separately authorized maintenance database connection. The command claims eligible unreferenced objects after seven days, removes the S3 bytes and records completion. Cached or previously downloaded email images can remain accessible beyond removal. Production scheduling is deferred.

The Visual editor runs on a separate browser origin. Local HTTP uses different loopback hostnames for the app and editor. For production configure `NEXT_PUBLIC_VISUAL_EDITOR_ORIGIN` as a separate HTTPS hostname, route only the two Visual editor assets there and keep app authentication cookies host-only. The proxy fails closed for editor files on the primary app hostname. The iframe bridge validates the sender origin, source window, and message type. It carries synthetic merge definitions and editor content without bearer tokens. Rendered email previews use a separate sandbox with scripts disabled.

Before release, schedule cleanup with the maintenance roles, monitor failed runs and pending reservations, and configure AWS cost monitoring for S3 and CloudFront. Verify the Unlayer plan and production editor isolation on the deployed hostnames. [Phase 6 acceptance](phases/phase-6-completion.md)

## Campaign draft creation and duplication

Next.js submits draft creation through a server action. Express resolves owned template and recipient sources and persists snapshots in one application transaction. Duplication locks the owned source and copies composition, recipient rows and inline image references. Campaign files and confirmed assignments start empty on the copy.

## Campaign preparation

The campaign wizard keeps details, template, workbook, attachments, sender, preview and review in one workspace. Next Server Actions forward authenticated requests to Express. Settings and recipients autosave independently using optimistic revisions. The step index resumes with the draft. Existing attachment and template mutations retain their own save paths. Settings and recipient writes retain local edits on recoverable errors.

Express validates saved data through one owner-scoped review endpoint. It evaluates each included row, consults owner suppressions for To, CC and BCC, reuses the safe renderer and file mapping checks, and estimates encoded size. The result includes structured findings and current evidence. The finish endpoint recomputes review and verifies warning acknowledgement. Draft status remains Draft. Phase 10 must independently revalidate the current campaign, sender authorization, recipients, suppressions, attachment availability and final MIME envelopes before accepting delivery. Review confirmation grants no durable authorization.

## Phase 10 delivery

PostgreSQL stores executions, intended messages, envelope addresses, publication deadlines, execution claims and attempts. Launch commits the intended work and the composition lock together. Express publishes pending identifiers to EC2 Redis in small batches and rechecks due work after queue loss. An expired pre-submission claim returns to pending. An expired submission becomes uncertain. Express alone performs authorization, personalization, S3 retrieval, MIME construction and Gmail operations. [EC2 Redis](DELIVERY_REDIS.md)

## Delivery scheduling and operational state

The three independent npm applications remain `frontend/`, `backend/` and `worker/`. Express extends the existing publisher to reconcile scheduled starts, mailbox ownership, quota and retry eligibility, and terminal campaign state. PostgreSQL is authoritative. Redis runs on the existing Sydney EC2 host. The worker consumes opaque identifiers using the authenticated internal Express API and its scoped Redis connection. [Delivery and recovery](phases/phase-11-progress.md)

## Phase 12 deployment model

The deployment model places Nginx and Express on a private web network and leaves the existing Redis deployment in place. The independently built worker remains disabled in production pending hosted synthetic acceptance. A host service obtains expiring STS sessions for Express and the independent cleanup commands. Each workload receives only its own read-only credential directory. Worker, Redis and Nginx receive no credential mount. Review host ingress and verify metadata and credential isolation on EC2 before activation. [Deployment runbook](DEPLOYMENT.md)

The owner retained the existing Sydney t3.micro and Vercel Hobby for eligible non-commercial development acceptance. Combined capacity and hosted acceptance remain open. Public commercial release requires a commercially eligible Vercel plan or owner approval to evaluate an eligible alternative host. Deployed Express shares one admission slot across template image uploads, attachment transfer and delivery preparation and submission. [Deployment runbook](DEPLOYMENT.md)
