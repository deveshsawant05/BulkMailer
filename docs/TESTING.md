# Testing

From `frontend/`, install the locked dependencies with `npm ci`. Tests use synthetic inputs. No Supabase or Gmail credentials are needed. Keep the application's private environment file separate from test fixtures. When running `npm run typecheck` without local app configuration, set `NEXT_PUBLIC_SUPABASE_URL` to `http://127.0.0.1:1` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to `sb_publishable_synthetic_ci_fixture` in the command environment. Next.js loads its build configuration while generating route types.

| Command | What it runs |
| --- | --- |
| `npm test` | Noninteractive default suite with unit tests and disposable PostgreSQL integration tests. |
| `npm run test:unit` | Node's test runner exercises the real action and configuration source with small provider stubs. It covers recipient normalization and deduplication, draft orchestration, template validation, configuration matrices, Gmail guard ordering, and AES-GCM compatibility. |
| `npm run test:integration` | In-memory PGlite applies the actual schema to each fresh database. The fixture supplies Supabase-style roles and `auth.uid()` and checks writes, rollback, and account boundaries under those roles. No Docker or existing database is needed. |
| `npm run test:e2e` | Playwright launches Chromium and an isolated production build. It checks the six public routes, ten sign-in redirects, five assets, keyboard navigation, labels, and responsive widths. |
| `npm run test:security` | Runs isolated Next.js compilation, reload, import-boundary, and canary tests. Turbopack and Webpack each run positive and negative cases. |

Install the pinned browser with `npm exec --offline -- playwright install chromium`. On Linux runners that need system packages, use `npm exec --offline -- playwright install --with-deps chromium`. The Playwright suite normally binds `127.0.0.1:32180`. Set `BULKMAILER_TEST_PORT` to an available port if needed. Temporary app copies and Playwright results live under ignored `frontend/.test-work/`. Fixtures close their own servers and remove their own sandbox. Production builds use a loopback font fixture and the browser blocks off-origin requests. Ordinary runtime configuration and UI are left in place.

The database tests run the actual PostgreSQL policies and routine. They do not reproduce hosted Auth, PostgREST, or hosted permissions. SEC-003 is a [known vulnerability](SECURITY_FINDINGS.md), so owner access to encrypted credential columns is not a passing requirement. OAuth stubs exercise call ordering and ciphertext writes only. Signed-in Supabase and Unlayer, real Google authorization, production font delivery, and full accessibility remain separate verification.

For an approved manual test, use a disposable Supabase project and test accounts. Verify registration, verification, recovery, Google sign-in, sender authorization, template creation and reopening, draft creation, and cross-account denial. Keep delivery offline. A failed test should fail the command. Use the failure output and local Playwright result directory to investigate. See [CI](CI.md) for the job scopes and audit policy.
