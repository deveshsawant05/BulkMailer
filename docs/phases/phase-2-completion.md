# Phase 2 completion

Phase 2 establishes the standalone Express service and a server-only Next.js client. Scope and acceptance criteria come from the [approved requirements](phase-2-requirements.md). Work began on clean local `main` at `5f208bc`. The existing Next.js UI, routes, feature implementations, Supabase session handling, database schema, and repository-wide secret scan were preserved. Phase 3 awaits owner approval.

## Checkpoints

| Checkpoint | Scope |
| --- | --- |
| `47a3c08` | Restored handoff and product requirements, reconstructed the evidence-based Phase 1 closeout, and stored the approved Phase 2 requirements. |
| `c4bf95f` | Added the independent backend package, security middleware, Supabase verifier, two endpoints, OpenAPI, and backend tests. |
| `43df13f` | Added the lazy Next.js server-only client, isolated contract tests, bundler guards, and backend CI. |
| `34ed661` | Verified provider audience rejection and fixed ESLint coverage of the process fixture. |
| `61d4f78` | Fixed Node watch startup with a missing optional `.env` and isolated production entry point fixtures. |
| Phase 2 documentation checkpoint | Recorded completed verification, trust boundaries, remaining limitations, and handoff. |

## Backend structure and dependencies

```text
backend/
  src/
    app.ts
    server.ts
    config/       env.ts, public-key.ts
    lib/          logger.ts
    middleware/   errors.ts, request-context.ts
    modules/
      auth/       me.ts, verify-user.ts
      health/     health.ts
  tests/          config, HTTP, provider, listener and loopback fixture
  .env.example
  .prettierrc.json
  eslint.config.mjs
  openapi.yaml
  package.json
  package-lock.json
  README.md
  tsconfig.json
```

| Dependency | Exact version | Role |
| --- | --- | --- |
| Express | `5.3.0` | HTTP routing and async error propagation. |
| Helmet | `9.0.0` | HTTP security headers. |
| Pino | `10.4.0` | Structured logs with explicitly selected fields. |
| Supabase JavaScript SDK | `2.121.0` | Supported Auth user verification. |
| Zod | `4.6.7` | Runtime environment and provider response validation. |
| Supertest | `7.3.2` | HTTP checks with the Node test runner. |

Development tooling pins TypeScript `6.0.3`, ESLint `10.17.0`, `@eslint/js` `10.0.1`, `typescript-eslint` `8.77.0`, Prettier `3.10.3`, and Express and Node declarations. Version and runtime compatibility were checked in the public npm registry and exercised on Node.js `24.15.0` with npm `11.12.1`. `skipLibCheck` bypasses the SDK's WebAuthn declaration conflict while first-party TypeScript remains strict.

## API and trust boundaries

| Endpoint | Successful response | Checks |
| --- | --- | --- |
| `GET /health` | `200 {"data":{"status":"ok"}}` | Reports process liveness. |
| `GET /api/v1/me` | `200 {"data":{"id":"<uuid>"}}` | Requires a permanent user verified by Supabase Auth. Applies `Cache-Control: no-store`. |

Errors use `error.code`, `error.message`, and `requestId`. Express generates `X-Request-Id`. Invalid authentication returns 401, provider unavailability returns 503, unknown routes return 404, and unexpected errors return a generic 500. The JSON parser and its 16 KiB limit are tested on a separate Express instance. Both production endpoints are read-only. See the [OpenAPI file](../../backend/openapi.yaml) and [REST conventions](../CONVENTIONS.md#rest-api-conventions).

The Next.js client gets the access token from the existing server-side Supabase session and forwards it to a fixed endpoint at a validated origin. Express calls `getUser(token)` against the configured trusted project and forms the response from the verified provider record. Tests cover forged headers, anonymous and non-user records, invalid, expired and revoked credentials, audience mismatch, dependency failures, redirects, and log and response canaries. Requests carry no refresh tokens or browser header passthrough. The frontend client prevents authenticated fetch caching and validates the returned identity shape. Existing feature paths continue independently of the service. [Architecture and migration map](../ARCHITECTURE.md)

## Verification

The test runs used tracked source snapshots, environment values for synthetic projects, local Auth fixtures, and disposable PostgreSQL tests. The browser runs started Next.js without Express. Frontend source and tests were identical between the verification snapshot and `61d4f78`, which changed backend startup only. Backend and contract suites were rerun after that fix.

| Check | Windows | Isolated Debian Bookworm |
| --- | --- | --- |
| Backend clean install, lint, typecheck, Prettier, and production build | PASS | PASS |
| Backend tests | PASS · 17 | PASS · 18 |
| Frontend clean install, lint, typecheck, and Prettier | PASS | PASS |
| Original frontend unit and disposable PostgreSQL tests | PASS · 4 unit + 4 PostgreSQL | PASS · 4 unit + 4 PostgreSQL |
| Original Playwright production-build regression | PASS · 19 | PASS · 19 |
| Next.js compilation security suite | PASS · 14, including the 12 Phase 1 checks | PASS · 14, including the 12 Phase 1 checks |
| Frontend to Express and Supabase SDK contract | PASS · 7 | PASS · 7 |
| Fresh `npm audit --audit-level=high` in both packages | PASS · 0 vulnerabilities | PASS · 0 vulnerabilities |

Compiled startup and liveness passed. The Linux suite exercised real SIGINT and SIGTERM. Windows used the SIGINT fixture in automated tests. A separate Windows console smoke delivered real Ctrl+C to the compiled listener and observed a clean exit. Development startup was verified with `npm run dev` and environment variables only. Source diff checks against `5f208bc` verified the preserved schema, UI and server actions, Supabase session code, and secret scan workflow.

`actionlint` 1.7.12 passed for all three workflows. The official checkout and setup-node release tags resolved to the immutable commits used in backend CI. Gitleaks 8.30.1 passed the redacted history scan with the existing reviewed exceptions. CI uses path-scoped pushes to `main` and manual dispatch, installs the services independently, verifies their contract, and uses `contents: read`. Hosted CI remains unverified. [Workflow and audit policy](../CI.md)

## Acceptance

| Criterion | Result |
| --- | --- |
| Independent install, build, startup, and supported shutdown | PASS |
| Strict TypeScript, lint, and formatting | PASS |
| Unsafe runtime configuration and privileged key rejection | PASS |
| Independent provider-interface verification and fail-closed routes | PASS with loopback provider fixtures |
| Forged identity rejection and sensitive data exclusion from responses and logs | PASS |
| Frontend server-only boundary and isolated backend communication | PASS |
| Frontend operation while Express is absent | PASS |
| Existing UI, routes, feature implementations, and schema preserved | PASS |
| Mandatory frontend and backend tests | PASS on Windows and isolated Linux |
| Dependency audits and repository-wide secret scan | PASS |
| Backend CI configuration and local review | PASS |
| Updated documentation and recoverable local checkpoints | PASS |
| Local-only work within Phase 2 authorization | PASS |
| Hosted CI and live authenticated provider workflows | UNVERIFIED |

## Deferred decisions and owner actions

SEC-001 through SEC-009 and ARCH-001 through ARCH-008 retain their prior statuses. No new open security finding was established during this phase. The SDK verification path makes an upstream Auth call for every structurally valid bearer attempt, subject to a two-second deadline. Proxy trust is disabled. Rate limiting, ingress controls, and distributed abuse protection require the deployment topology and owner-approved rules. [Security requirements](../SECURITY.md#express-boundary), [security findings](../SECURITY_FINDINGS.md), [technical debt](../TECHNICAL_DEBT.md)

The owner still needs to verify real credential classes and historical exposure privately. Live Auth, Gmail, Unlayer, hosted GitHub Actions, and production deployment details remain pending. Phase 3 owns further auth and authorization work. Phase 4 owns database access grants and prevention of direct browser bypass. [Updated handoff](../HANDOFF.md)
