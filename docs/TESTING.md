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
| `npm run test:backend` | Runs the real frontend client against an isolated Express service and loopback Supabase Auth fixture. Build `backend/` first. |

Install the pinned browser with `npm exec --offline -- playwright install chromium`. On Linux runners that need system packages, use `npm exec --offline -- playwright install --with-deps chromium`. The Playwright suite normally binds `127.0.0.1:32180`. Set `BULKMAILER_TEST_PORT` to an available port if needed. Temporary app copies and Playwright results live under ignored `frontend/.test-work/`. Fixtures close their own servers and remove their own sandbox. Production builds use a loopback font fixture and the browser blocks off-origin requests. Ordinary runtime configuration and UI are left in place.

The browser suite runs without a configured or listening Express backend. Existing unit and disposable PostgreSQL tests cover business paths without the new backend. The contract suite loads the frontend transport with a synthetic cookie-session adapter and uses the compiled Express app and real Supabase SDK against loopback HTTP. It checks explicit token forwarding, verified identity, invalid identity, key classification parity, redirects, and timeout and unavailable-backend handling. It does not test live Next.js cookies or hosted Supabase Auth.

The database tests run the actual PostgreSQL policies and routine. They do not reproduce hosted Auth, PostgREST, or hosted permissions. SEC-003 is a [known vulnerability](SECURITY_FINDINGS.md), so owner access to encrypted credential columns is not a passing requirement. OAuth stubs exercise call ordering and ciphertext writes only. Signed-in Supabase and Unlayer, real Google authorization, production font delivery, and full accessibility remain separate verification.

For an approved manual test, use a disposable Supabase project and test accounts. Verify registration, verification, recovery, Google sign-in, sender authorization, template creation and reopening, draft creation, and cross-account denial. Keep delivery offline. A failed test should fail the command. Use the failure output and local Playwright result directory to investigate. See [CI](CI.md) for the job scopes and audit policy.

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
