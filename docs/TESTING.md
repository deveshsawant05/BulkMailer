# Testing

## Frontend

From `frontend/`, install the locked dependencies with `npm ci`. Tests use synthetic inputs. No Supabase or Gmail credentials are needed. Keep the application's private environment file separate from test fixtures. When running `npm run typecheck` without local app configuration, set `NEXT_PUBLIC_SUPABASE_URL` to `http://127.0.0.1:1` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to `sb_publishable_synthetic_ci_fixture` in the command environment. Next.js loads its build configuration while generating route types.

| Command | What it runs |
| --- | --- |
| `npm test` | Noninteractive default suite with unit tests and disposable PostgreSQL integration tests. |
| `npm run test:unit` | Node's test runner exercises the real action and configuration source with small provider stubs. It covers recipient normalization and deduplication, draft orchestration, template validation, configuration matrices, the Gmail BFF origin and redirect boundary, and malformed or repeated callback fields. |
| `npm run test:integration` | In-memory PGlite applies the actual schema to each fresh database. The fixture supplies Supabase-style roles and `auth.uid()` and checks writes, rollback, and account boundaries under those roles. No Docker or existing database is needed. |
| `npm run test:e2e` | Playwright launches Chromium and an isolated production build. It checks the six public routes, ten sign-in redirects, five assets, keyboard navigation, labels, and responsive widths. |
| `npm run test:security` | Runs isolated Next.js compilation, reload, import-boundary, and canary tests. Turbopack and Webpack each reject client imports of server-only Gmail configuration and of the Express API client. |
| `npm run test:backend` | Runs the frontend client against Express with a loopback identity fixture and an in-memory migrated PostgreSQL adapter. Covers the credential writer, template and campaign data paths, dashboard reads, rollback and two-account isolation. Build `backend/` first. |

Install the pinned browser with `npm exec --offline -- playwright install chromium`. On Linux runners that need system packages, use `npm exec --offline -- playwright install --with-deps chromium`. The Playwright suite normally binds `127.0.0.1:32180`. Set `BULKMAILER_TEST_PORT` to an available port if needed. Temporary app copies and Playwright results live under ignored `frontend/.test-work/`. Fixtures close their own servers and remove their own sandbox. The browser checks use the bundled Montserrat font and block off-origin requests. Ordinary runtime configuration and UI are left in place.

The browser suite runs without a configured or listening Express backend. The contract suite loads the frontend transport with a synthetic cookie-session adapter. It checks bearer forwarding, verified and rejected identity, redirects, and transport failures. The persistence suite runs actual Express routes and private Gmail routines against migrated PGlite through an injected connection adapter. It does not verify the real PostgreSQL driver, live Next.js cookies, hosted Auth or PostgREST.

The offline database tests run the versioned SQL and policies. The real PostgreSQL probe also runs a restricted application login without usage of the provider-owned `auth` schema. The hosted Phase 4 acceptance uses real Auth identities, PostgREST and the verified PostgreSQL pools. Google responses in the Gmail callback fixture are synthetic. Signed-in Unlayer, real Google sender authorization, production font delivery and full accessibility belong to their respective feature or release checks. [Phase 4 evidence](phases/phase-4-completion.md)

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

Phase 8 uses signed-in Chromium fixtures for the attachment workspace and disposable PostgreSQL 17 for real concurrent reservation tests. Build the backend first, then run the cross-service suite with separate fresh fixture clusters for `BULKMAILER_TEST_IMAGE_POSTGRES_PORT` and `BULKMAILER_TEST_RECIPIENT_POSTGRES_PORT`. The migrations create cluster-wide roles. Live S3 uses small synthetic objects under the private prefix. Hosted Supabase migration and PostgREST acceptance require a development admin session. [Phase 8 evidence](phases/phase-8-progress.md)

Run the optional real-driver probe from `backend/` after `npm run build`. Set `BULKMAILER_TEST_POSTGRES_BIN` to a PostgreSQL 17 bin directory containing `initdb`, `pg_ctl` and `postgres`, then run `node --test tests/postgres.probe.cjs`. The probe creates a fresh temporary cluster, listens on loopback only and generates synthetic passwords in the fixture. It exercises migrated PostgreSQL through both real driver pools and cleans up its cluster. Ordinary application startup and the PGlite suites have no dependency on these binaries.

The production browser suite checks that login and signup submit via native POST with JavaScript disabled. It intercepts the request before it reaches the server. Synthetic credentials remain in the request body and off the URL. The offline suite does not verify provider email links, session lifecycle or PostgREST grants.

## Phase 4 provider acceptance

The owner authorized replacement, two controlled Auth accounts, synthetic application writes, and fixture cleanup in the configured development project. Use the same account pairs for own-row and cross-owner assertions. Protect original Auth accounts, keep credentials out of evidence, and keep mail delivery paused. [Authorized cutover](phases/phase-4-hosted-cutover.md)

The offline suite covers fresh and populated database fixtures without altering the hosted project. If a fresh provider-backed rehearsal is needed, a separate hosted test project offers provider parity without affecting development data. A short-lived test-only Supabase stack is another option where the runner supports it. Both require separate approval. Do not reset the configured project to simulate a fresh installation.

| Boundary | Offline coverage retained | Required live evidence |
| --- | --- | --- |
| Supabase Auth | Unit tests for validation, link handling and recovery decisions. Chromium checks native login and signup POST without JavaScript. SDK contract tests use a loopback stub. | Verify registration and verification links, resend/expiry and replay handling, password login, scoped and global logout across sessions, recovery across browsers, and existing Google sign-in behavior. Use approved test addresses and provider settings. The retired lifecycle tested real provider behavior and submissions before hydration, including keyboard submission. |
| Fresh install and populated upgrade | PGlite runs versioned SQL, including migrated ciphertext and attachment references, rollback and preservation of IDs. | Compare migration history, effective grants, RLS, schema exposure, trigger/function ownership, and default privileges with the intended catalog. Verify the application scope and original Auth account count after cutover. |
| PostgREST | SQL tests simulate browser roles and default grants. | With the publishable key, verify anonymous denial and use real access tokens for two accounts to verify denial on their own and the other account's application rows. Test reads, writes and the draft RPC. Confirm that the private schema and credential writer are unreachable. Capture statuses and safe error codes only. |
| Express and RLS | PGlite verifies account isolation on a reused connection. The bridge handler tests both authentication factors, verified ownership, rejection of unexpected input, and safe logging. | Verify existing template, campaign, sender and dashboard workflows through the wired service. Alternate both identities on a real database pool, verify owner access and cross-owner denial, and confirm that errors roll back with no identity carryover. |
| Gmail credential storage | SQL verifies ciphertext migration, private access restrictions and the scoped write operation. | Use synthetic ciphertext. Verify browser and normal runtime roles cannot read or write credentials, and the writer role cannot read them. Verify the full Next callback-to-Express path, wrong or missing service credentials and bearer tokens, verified owner binding, atomic writes and redacted logs. Use a controlled callback fixture and keep real Gmail grants out of the test. |

Record the checkpoint, environment type, role and expected/actual result for each gate. Keep credentials, tokens, ciphertext and recipient data out of evidence. The [Phase 4 completion report](phases/phase-4-completion.md) records the live data and credential checks. Phase 3 records the authorized real Auth lifecycle tests. SEC-001, SEC-002 and SEC-009 have separate acceptance criteria.

Use the [hosted cutover runbook](phases/phase-4-hosted-cutover.md) for stage boundaries, role provisioning and recovery.

## Phase 5 sender acceptance

The backend suite checks signed Google identity claims, scope rejection, AES-GCM authentication, refresh error classification and the fixed verification payload. The frontend backend suite exercises migrated SQL and shared mailbox behavior with synthetic Google responses. The workspace Playwright tests cover signed-in sender layouts, the responsive drawer, native sender POST without JavaScript and a sender-free draft. Inspect snapshots in the ignored `frontend/.test-work/phase-5/` directory.

For hosted regression use the already authorized development project, verified PostgreSQL TLS, two confirmed synthetic accounts, and a stubbed Google provider. Exercise actual anonymous and authenticated PostgREST denials, the separate restricted roles, concurrent callback consumption and mailbox verification, and campaign-reference preservation. Clean only task-created fixtures. Phase 5 live acceptance separately used owner consent, the normalized grant persisted after validation, and durable Gmail acceptance records. Use aggregate read-only checks to review those records without exposing identities or credentials. [Phase 5 results](phases/phase-5-completion.md)

## Phase 6 acceptance

- The disposable Express and PostgreSQL persistence suite covers the six seeded categories, published-template protection, personal copies, revisions, cross-owner denial, image validation, signature ownership, campaign snapshot refresh, retained references and idempotent cleanup claims. The focused backend suite checks sanitizer behavior, variable contexts, content structure and image decoding.
- Development migration `20261229000600` committed with one pre-existing Auth user preserved and six published starters. The real restricted pools connected using the configured database CA. The app role can access image metadata under RLS. Both runtime roles lack direct Gmail credential read permission. Anonymous hosted PostgREST returned HTTP 401 with SQLSTATE 42501 for templates, variables, signatures and the two image tables. Two temporary confirmed accounts returned ten HTTP 403 / SQLSTATE 42501 denials for the same PostgREST tables. The real restricted application login could insert an owned template and could not read it from the other account context. Both temporary users were removed.
- AWS verified a private SSE-S3 bucket and deployed OAC, restricted to `images/*` and the single distribution ARN. A disposable image delivered as HTTPS 200 with `image/png`. Direct anonymous S3 object reads and bucket listing returned 403. HTTP delivery redirected to HTTPS. The Express upload fixture also uploaded through the scoped writer role and downloaded through CloudFront. The separate deletion profile removed the fixture.
- Desktop and mobile editor and template screenshots are under `frontend/.test-work/phase-6/`. Settings and drawer captures are under `frontend/.test-work/phase-5/`. The live Unlayer authoring and reload check uses `BULKMAILER_TEST_LIVE_UNLAYER=1` with the workspace Playwright suite. Use synthetic content only. The ordinary suite can run offline.

Live signed-in Chromium acceptance passed the project-less Unlayer workflow for inserting an image with a URL placeholder, editing alt text, inserting a body variable and explicitly saving the editable design. The synthetic Tiptap browser workflow passed autosave, failed-save recovery, explicit save and reopen.

The final results and preserved owner formatting warnings are in the [Phase 6 completion report](phases/phase-6-completion.md). The browser acceptance command selects the tracked public and workspace suites explicitly so owner capture scripts do not enter the regression suite.

To repeat the concurrent quota and reference race test, start a fresh disposable Supabase PostgreSQL 17 container with port 5432 bound to a loopback port and the synthetic password `fixture-only`. Create the empty database `bulkmailer_image_fixture` owned by `postgres` inside that container. Set `BULKMAILER_TEST_IMAGE_POSTGRES_PORT` to the bound port and run `npm run test:backend` from `frontend/` after building Express. The test applies the migrations and creates synthetic accounts and roles. Each run requires a fresh container. The default suite skips this test when the loopback port is absent.

## Phase 7 recipient acceptance

After building Express, run `node --test tests/backend/recipients.test.cjs` from `frontend/` for the migrated HTTP and RLS fixture. It covers CSV and paste parsing, text preservation, invalid and excluded rows, duplicate conflict handling, cross-owner writes and exports, snapshot independence, template replacement and personalization issues. For the real race check use a fresh PostgreSQL 17 container on a loopback-only port with the synthetic password `fixture-only` and a fresh `bulkmailer_recipient_fixture` database. Set `BULKMAILER_TEST_RECIPIENT_POSTGRES_PORT` to its port. Use a separate fresh cluster for the Phase 6 image race because the migrations create instance roles.

The signed-in workspace browser suite covers CSV review, exclusions, autosave, keyboard grid navigation and the sandboxed recipient preview at 1440 and 390 pixels. It uses synthetic identities and an HTTP fixture. Optional live Unlayer verification remains the Phase 6 provider check. The hosted Phase 7 probe uses the verified CA, the existing restricted application and Gmail roles, two confirmed synthetic Auth accounts and real PostgREST requests. It removes only test-created accounts and their fixtures. [Phase 7 evidence](phases/phase-7-completion.md)

## Phase 9 preparation

Workspace Chromium runs use signed-in synthetic provider fixtures. The migrated recipient suite runs actual Express routes and SQL under the restricted role. It checks stale settings and review revisions, independent snapshots, sender and suppression isolation, template replacement, additional-address validation and a 5,000-row workload. Use the opt-in PostgreSQL loopback fixture for the real concurrency probes. Hosted Phase 9 acceptance passed with authorized synthetic accounts, verified TLS and both restricted runtime logins. Migration history was checked separately through a read-only dashboard query. The focused payload checks verified the API byte boundary and browser error recovery. Target the official workspace spec explicitly to exclude the owner capture test. [Phase 9 verification](phases/phase-9-progress.md)

## Phase 10 delivery

Run `npm test` in `worker/` for compiled worker tests covering job validation, the internal HTTP contract and configuration. Default CI uses synthetic fixtures without Redis.

For the opt-in end-to-end check, open the [SSM tunnel](DELIVERY_REDIS.md#windows-development), install dependencies and run `npm run build` in both `backend/` and `worker/`. Configure `worker/.env.local`, then run from `frontend/`.

```powershell
$env:BULKMAILER_TEST_EC2_REDIS='1'
node --env-file=../worker/.env.local --test tests/backend/delivery.test.cjs
Remove-Item Env:BULKMAILER_TEST_EC2_REDIS
```

The test starts the compiled worker as a separate process with scoped credentials and talks to an Express fixture in the test process. It isolates a randomized development namespace, interrupts the worker's own Redis connections to verify recovery, and exercises the graceful shutdown handler through a signal fixture. The worker consumes jobs from EC2 Redis, and the fixture uses synthetic provider responses and disposable in-memory PostgreSQL by default. Set `BULKMAILER_TEST_DELIVERY_POSTGRES_PORT` only for a fresh disposable PostgreSQL cluster with the fixture database and synthetic login. The test creates schemas and roles.

The controlled synthetic check asserts that the rendered personalization and both attachment payloads reach the simulated Gmail transport exactly once. For hosted acceptance, use the existing project CA through `NODE_EXTRA_CA_CERTS` before starting Node, the real restricted logins, synthetic Auth accounts and confirmed PostgREST sessions. The disposable test's schema creation and unrestricted fixture scans are unsuitable for hosted development. Scope all fixture writes and cleanup to the recorded fixture IDs. Use a separate acceptance namespace on EC2 Redis.

## Phase 11 delivery reliability

The delivery probe in `frontend/tests/backend/delivery.test.cjs` covers scheduled eligibility, missed starts, withdrawal and stale claims, lifecycle races, bounded retry state, recovery, owner-scoped notifications and historical attachment expiry. Use the existing disposable PostgreSQL and private EC2 options from Phase 10. Backend tests exercise DST conversion and structured provider responses. Signed-in Chromium fixtures capture desktop and mobile evidence under `frontend/.test-work/phase-11/`. [Actual acceptance outcomes](phases/phase-11-progress.md)

## Phase 12 preparation verification

See the [Phase 12 checkpoint](phases/phase-12-progress.md) for local verification and the [deployment runbook](DEPLOYMENT.md) for blocked hosted checks. Use synthetic provider and data fixtures for deployment acceptance.

Build Express then run `npm run test:backend` in `frontend/`. The direct transfer fixture validates exact 5 MiB and 10 MB payloads, byte-for-byte download, and grant rejection paths. The delivery fixture launches a deployed synthetic execution and verifies immutable environment and provider bindings. Set the existing disposable PostgreSQL port option for PostgreSQL 17 coverage. Run the named official workspace Chromium tests for campaign attachments and the standard template editor for desktop and mobile regression evidence.
