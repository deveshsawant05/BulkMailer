# Testing

## Frontend

From `frontend/`, install the locked dependencies with `npm ci`. Tests use synthetic inputs. No Supabase or Gmail credentials are needed. Keep the application's private environment file separate from test fixtures. When running `npm run typecheck` without local app configuration, set `NEXT_PUBLIC_SUPABASE_URL` to `http://127.0.0.1:1` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to `sb_publishable_synthetic_ci_fixture` in the command environment. Next.js loads its build configuration while generating route types.

| Command | What it runs |
| --- | --- |
| `npm test` | Noninteractive default suite with unit tests and disposable PostgreSQL integration tests. |
| `npm run test:unit` | Node's test runner exercises the real action and configuration source with small provider stubs. It covers recipient normalization and deduplication, draft orchestration, template validation, configuration matrices, Gmail guard ordering, and AES-GCM compatibility. |
| `npm run test:integration` | In-memory PGlite applies the actual schema to each fresh database. The fixture supplies Supabase-style roles and `auth.uid()` and checks writes, rollback, and account boundaries under those roles. No Docker or existing database is needed. |
| `npm run test:e2e` | Playwright launches Chromium and an isolated production build. It checks the six public routes, ten sign-in redirects, five assets, keyboard navigation, labels, and responsive widths. |
| `npm run test:security` | Runs isolated Next.js compilation, reload, import-boundary, and canary tests. Turbopack and Webpack each reject client imports of server-only Gmail configuration and of the Express API client. |
| `npm run test:backend` | Runs the frontend client against Express with a loopback identity fixture and an in-memory migrated PostgreSQL adapter. Covers the credential writer, template and campaign data paths, dashboard reads, rollback and two-account isolation. Build `backend/` first. |

Install the pinned browser with `npm exec --offline -- playwright install chromium`. On Linux runners that need system packages, use `npm exec --offline -- playwright install --with-deps chromium`. The Playwright suite normally binds `127.0.0.1:32180`. Set `BULKMAILER_TEST_PORT` to an available port if needed. Temporary app copies and Playwright results live under ignored `frontend/.test-work/`. Fixtures close their own servers and remove their own sandbox. The browser checks use the bundled Montserrat font and block off-origin requests. Ordinary runtime configuration and UI are left in place.

The browser suite runs without a configured or listening Express backend. The contract suite loads the frontend transport with a synthetic cookie-session adapter. It checks bearer forwarding, verified and rejected identity, redirects, and transport failures. The persistence test runs the actual Express routes and Gmail writer routine against migrated PGlite through an injected connection adapter. It does not verify the real PostgreSQL driver, live Next.js cookies, hosted Auth or PostgREST.

The database tests run the actual PostgreSQL policies and routine. They do not reproduce hosted Auth, PostgREST, or hosted permissions. SEC-003 is a [known vulnerability](SECURITY_FINDINGS.md), so owner access to encrypted credential columns is not a passing requirement. OAuth stubs exercise call ordering and ciphertext writes only. Signed-in Supabase and Unlayer, real Google authorization, production font delivery, and full accessibility remain separate verification.

Normal development uses the configured hosted project. Obtain separate authorization before hosted verification of Auth, PostgREST, or signed-in workflows. Use approved accounts and request scopes, with no real email delivery or data changes unless authorized. See [CI](CI.md) and the [Auth configuration](AUTH_DEPLOYMENT.md).

## Backend

Use Node.js 24.15.0 and npm from `backend/`. Runtime credentials and committed `.env` files are unnecessary for these commands.

| Command | Effect |
| --- | --- |
| `npm ci` | Reproduce the backend dependency tree using its own lockfile. |
| `npm run lint`, `npm run typecheck`, `npm run format:check` | Check ESLint, strict TypeScript, and Prettier. |
| `npm run build` | Compile `src/` into `dist/`. |
| `npm test` | Compile and run Node test runner, Supertest, loopback Auth fixtures and production entry point smoke tests. |
| `npm audit --audit-level=high` | Fetch current advisories and enforce the repository's audit threshold. |

Backend tests verify configuration, HTTP headers and errors, forged identity, provider outcomes and timeouts, safe log and response canaries, and process startup. Parser tests use a separate Express instance with JSON request handling. Linux exercises SIGINT and SIGTERM delivery. Windows invokes the SIGINT handler through a child-process fixture because Node's `child.kill()` on Windows terminates the process. Run the frontend contract suite from `frontend/` after the production build exists.

## Hosted provider verification

Run the optional real-driver probe from `backend/` after `npm run build`. Set `BULKMAILER_TEST_POSTGRES_BIN` to a PostgreSQL 17 bin directory containing `initdb`, `pg_ctl` and `postgres`, then run `node --test tests/postgres.probe.cjs`. The probe creates a fresh temporary cluster, listens on loopback only and generates synthetic passwords in the fixture. It exercises migrated PostgreSQL through both real driver pools and cleans up its cluster. Ordinary application startup and the PGlite suites have no dependency on these binaries.

The production browser suite checks that login and signup submit via native POST with JavaScript disabled. It intercepts the request before it reaches the server. Synthetic credentials remain in the request body and off the URL. The offline suite does not verify provider email links, session lifecycle or PostgREST grants.

## Phase 4 provider acceptance

The owner selected the hosted Supabase project already configured in the environment for live acceptance. Run read-only connectivity and access checks first. Obtain separate approval for account creation, fixture writes, email lifecycle exercises, or any migration or configuration change. Use two explicitly approved test accounts for cross-account evidence. Keep the checks manual until there is a demonstrated need to automate hosted access.

The offline suite covers fresh and populated database fixtures without altering the hosted project. If a fresh provider-backed rehearsal is needed, a separate hosted test project offers provider parity without affecting development data. A short-lived test-only Supabase stack is another option where the runner supports it. Both require separate approval. Do not reset the configured project to simulate a fresh installation.

| Boundary | Offline coverage retained | Required live evidence |
| --- | --- | --- |
| Supabase Auth | Unit tests for validation, link handling and recovery decisions. Chromium checks native login and signup POST without JavaScript. SDK contract tests use a loopback stub. | Verify registration and verification links, resend/expiry and replay handling, password login, scoped and global logout across sessions, recovery across browsers, and existing Google sign-in behavior. Use approved test addresses and provider settings. The retired lifecycle tested real provider behavior and submissions before hydration, including keyboard submission. |
| Fresh install and populated upgrade | PGlite runs versioned SQL, including migrated ciphertext and attachment references, rollback and preservation of IDs. | Compare the configured project's migration history and effective grants, RLS, schema exposure, trigger/function ownership, and default privileges with the intended catalog under a separately approved read-only scope. Verify the expected state after any separately approved upgrade. |
| PostgREST | SQL tests simulate browser roles and default grants. | With the publishable key, verify anonymous denial and use real access tokens for two accounts to verify denial on their own and the other account's application rows. Test reads, writes and the draft RPC. Confirm that the private schema and credential writer are unreachable. Capture statuses and safe error codes only. |
| Express and RLS | PGlite verifies account isolation on a reused connection. The bridge handler tests both authentication factors, verified ownership, rejection of unexpected input, and safe logging. | Verify existing template, campaign, sender and dashboard workflows through the wired service. Alternate both identities on a real database pool, verify owner access and cross-owner denial, and confirm that errors roll back with no identity carryover. |
| Gmail credential storage | SQL verifies ciphertext migration, private access restrictions and the scoped write operation. | Use synthetic ciphertext. Verify browser and normal runtime roles cannot read or write credentials, and the writer role cannot read them. Verify the full Next callback-to-Express path, wrong or missing service credentials and bearer tokens, verified owner binding, atomic writes and redacted logs. Use a controlled callback fixture and keep real Gmail grants out of the test. |

Record the checkpoint, environment type, role and expected/actual result for each gate. Keep credentials, tokens, ciphertext values and recipient data out of evidence. Keep SEC-003 open until the live database, PostgREST and wired bridge gates pass and the authorized cutover is complete. SEC-001 and SEC-002 have separate acceptance criteria.

Use the [hosted cutover runbook](phases/phase-4-hosted-cutover.md) for stage boundaries, role provisioning and recovery.
