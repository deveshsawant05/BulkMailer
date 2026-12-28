# Session handoff

Read this file and [project status](PROJECT_STATUS.md) first. Read only the additional documents and source relevant to the approved task. Follow [AGENTS.md](../AGENTS.md). The owner decides product behavior, material architecture changes, and phase approvals. Work on local `main` and preserve existing changes. The Phase 1 reference is `5f208bc`. The final Phase 2 implementation checkpoint is `61d4f78`, followed by the verification and handoff documentation commit. See the [Phase 2 completion report](phases/phase-2-completion.md) for checkpoint history and acceptance evidence.

## Where work stands

BulkMailer is offline. It prepares personalized campaigns and includes application sign-in, Gmail sender authorization, reusable templates, campaign drafts, and basic dashboard statistics. The owner reported an empty database. Scheduling, delivery, subscriptions, and expanded analytics are planned. See [product requirements](PRODUCT_REQUIREMENTS.md) for delivered paths and undecided behavior. The [roadmap](ROADMAP.md) describes the order of work. Public release is gated by the [security findings](SECURITY_FINDINGS.md), including auth redirect handling, direct access to encrypted sender credentials, Gmail callback state, and template preview isolation.

Phase 2 added an independently installable Express 5 app to establish the backend boundary. Both packages are verified on Node.js 24.15.0. The Express service currently owns configuration, liveness, and identity verification. The [Next server-only client](../frontend/src/lib/backend/client.ts) reads the cookie-scoped session on invocation and sends its access token to the fixed `/api/v1/me` endpoint. Express verifies it using Supabase Auth and returns only the verified user ID. Existing frontend screens and actions can run independently of Express. The backend uses a public Supabase project key. Data access remains with the existing frontend paths under current grants and RLS.

## Find the authoritative detail

| Need | Where to read |
| --- | --- |
| Local startup and allowed environment settings | [Root README](../README.md), [backend guide](../backend/README.md), [frontend example](../frontend/.env.example), and [backend example](../backend/.env.example) |
| Request contract and ownership | [OpenAPI](../backend/openapi.yaml), [architecture and migration map](ARCHITECTURE.md), and [Phase 2 decision](decisions/0002-express-backend-foundation.md) |
| Change authorization or credentials | [Security requirements](SECURITY.md), [security register](SECURITY_FINDINGS.md), and [database notes](DATABASE.md) |
| Test commands and workflow scopes | [Testing](TESTING.md) and [CI](CI.md) |
| TypeScript, API, and code conventions | [Conventions](CONVENTIONS.md) and [technical debt](TECHNICAL_DEBT.md) |
| Original scope and signed-off baseline | [Phase 2 requirements](phases/phase-2-requirements.md) and [Phase 1 report](phases/phase-1-completion.md) |

## How to verify further work

- Install each package separately with `npm ci`. Use the [testing guide](TESTING.md) for synthetic frontend build values and browser setup. From `backend/`, `npm test` compiles the service and runs standalone HTTP, provider and startup tests. Run `npm run test:backend` from `frontend/` against that compiled app to check the shared contract. It uses a synthetic frontend session and local provider fixture.
- Keep actual `.env` files private. Use isolated source copies without private environment files for browser and build tests. Use disposable database fixtures for persistence and authorization changes. Keep real email delivery disabled during verification. Record which operating systems, fixtures, and provider behaviors the checks exercise.
- The log format uses explicit request identifiers, duration, status and fixed event codes. Route errors and provider outcomes use stable codes. Add application authorization, ownership, and validation at the service boundary as features migrate. Preserve the caller's access restrictions and document sensitive trust-boundary changes in the security register.
- Local audits, workflow lint and secret scanning are reproducible from the [CI guide](CI.md). The workflows are verification only. GitHub-hosted execution and live provider behavior still need separate approval and evidence. Before approval to push, review Vercel automatic deployment and its production branch association. The Phase 2 acceptance pass applies to the local foundation while the app remains offline.

## Immediate next steps

Wait for approval before starting Phase 3. The next scope is to establish the application authentication and authorization lifecycle across Next.js and Express and address SEC-006 and SEC-007. Review the existing login, signup, proxy, session, and callback paths before implementation. Evaluate how the selected Supabase verification method handles expiry and revocation. Feature migrations, database credential design, and restrictions on direct browser data access follow their approved phases. The service's production ingress, trusted proxy configuration, rate limiting, and deployment architecture require a separate decision before exposure.

The owner still needs to verify actual credential classes and configuration privately, confirm any historical exposure, and separately authorize hosted CI and authenticated-provider checks. Maintain documentation in the repository as decisions are made and update this handoff before completing major work.
