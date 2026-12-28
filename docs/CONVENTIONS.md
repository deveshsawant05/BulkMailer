# BulkMailer coding conventions

These conventions apply to new work by developers and coding agents. Existing exceptions are tracked below and can be addressed during approved feature work.

## Engineering principles

- Prefer clear domain names, explicit dependencies, and straightforward code. Keep changes local to the feature or boundary that owns the behavior.
- Keep business rules deterministic and testable where practical. Make database writes, redirects, and provider calls easy to identify and verify.
- Work incrementally. Describe behavior changes, security implications, and verification gaps with evidence from the affected workflow.

## Naming

| Item | Convention and example |
| --- | --- |
| React components, types, and interfaces | PascalCase, such as `TemplateForm` and `CampaignInput` |
| Functions and variables | camelCase with domain terms, such as `createCampaign` and `recipientCount` |
| React hooks | Start with `use`, such as `useIsMobile` |
| Booleans | Use a readable predicate, such as `isSaving`, `hasRecipients`, or `canEditTemplate` |
| Ordinary filenames and directories | kebab-case, such as `token-encryption.ts` |
| Module-level constants and environment variables | UPPER_SNAKE_CASE, such as `IV_LENGTH` and `GOOGLE_REDIRECT_URI` |
| Database identifiers | snake_case, such as `campaign_recipients` and `user_id` |

Use names such as `campaignDraft` or `oauthResponse` when `data`, `temp`, or `handler` hides the purpose. Follow the framework's reserved names (`page`, `layout`, `route`, and `proxy`) and established third-party API names.

## Repository and module placement

| Location | What belongs there |
| --- | --- |
| [`frontend/src/app/`](../frontend/src/app/) | Next.js routes, layouts, route handlers, and server actions. Keep route entry points focused on framework concerns and feature coordination. |
| [`frontend/src/components/`](../frontend/src/components/) | Feature UI grouped by feature, as in `templates/`, and reusable primitives in `ui/`. Keep feature-specific hooks near their consumers. |
| [`frontend/src/hooks/`](../frontend/src/hooks/) | Hooks reused across features. |
| [`frontend/src/lib/`](../frontend/src/lib/) | Shared helpers and external integration adapters. Keep dedicated integration code in a named folder, as with `supabase/` and `gmail/`. |
| [`frontend/`](../frontend/) | Next.js, TypeScript, lint, formatting, and package configuration. Keep repository-wide editor and Git settings at the root. |
| [`backend/`](../backend/) | Express application, runtime config, middleware, feature modules, HTTP contract, and tests. Keep its npm install and lockfile independent. |
| [`supabase/schema.sql`](../supabase/schema.sql) and `docs/` | Database setup and engineering documentation, respectively. |

As features grow, group their components, domain types, validation, and server-side rules by feature. Keep types close to their consumers and move them to a shared module only when multiple consumers need the same contract. Place feature tests near the code they verify once the test layout is approved, with cross-feature smoke tests in the agreed frontend test location. Create directories when they have a clear owner and actual content.

The Express service establishes the backend boundary. Existing Next.js data paths move in their approved feature phases. Future workers use authenticated backend interfaces.

## Responsibilities and imports

- Keep presentation and UI state separate from server-side authorization, business rules, data access, and provider calls. One focused module can cover closely related responsibilities. Extract code when it clarifies ownership or makes a rule testable.
- Use `@/` across application directories and relative imports for nearby files in the same feature. [`tsconfig.json`](../frontend/tsconfig.json) maps `@/*` to `./src/*`. Avoid deep relative paths, unnecessary barrel exports, and circular dependencies.
- Keep server-only modules out of client import graphs. Client components may call explicitly exposed server actions. Verify identity and permissions inside the action or route handler before protected operations.
- Choose components with predictable props and functions with clear inputs, results, and side effects. Keep state local to its owner and derive values when practical. Split complex code by responsibility and readability.

## TypeScript, validation, and errors

- Use strict TypeScript for new first-party application modules. Convert existing JavaScript during approved feature refactors. JavaScript remains appropriate for framework configuration and justified vendor assets.
- The current frontend has 20 TS/TSX and 67 JS/JSX modules under `src/`, plus a JSDoc-checked CommonJS configuration validator shared with Next.js. Before the configuration work, the formatting comparison counted 88 emitted modules: 85 application modules and three tool configuration modules. CSS, data, and static assets are outside those counts. With `allowJs` enabled and `checkJs` unset, strict mode provides partial coverage of the JavaScript codebase.
- Treat untrusted request fields and uncertain external values as `unknown` until checked. Validate types and allowed values at runtime before use. Handle null and undefined explicitly. Use assertions only where an invariant has been established. Justify explicit `any` and keep compiler suppressions specific to a documented limitation.
- Return actionable errors for expected rejections and handle unexpected failures with safe logging and a suitable user message. Check write results and preserve consistent state when an operation can fail partway. Keep credentials, tokens, and sensitive payloads out of user messages and logs.

## REST API conventions

- Version application routes under `/api/v1/`. Process liveness is `/health`. Describe routes and explicit response DTOs in [OpenAPI](../backend/openapi.yaml).
- Validate body, path, and query fields at the route boundary when used. Apply the bounded JSON parser only to routes that accept JSON and validate each route's payload schema. Return the selected response fields inside `data`.
- Use HTTP status and stable error codes. Reply with `error.code`, `error.message`, and the server-generated `requestId`. Use `401 UNAUTHENTICATED` for rejected credentials, `403 FORBIDDEN` for a verified caller who lacks permission when authorization endpoints are added, and `404 NOT_FOUND` for missing resources. Use `503 DEPENDENCY_UNAVAILABLE` for temporary dependency failure and `500 INTERNAL_ERROR` for unexpected failures. Keep messages safe and consistent.
- When list endpoints arrive, define a stable order and a validated limit and cursor in each contract. Choose bounds and cursor semantics with the feature and its storage query.

## Security boundaries

- Treat browser state and client-supplied identifiers as untrusted. Verify identity on the server and enforce authorization for each protected operation. Keep RLS as an independent data-access safeguard.
- Keep private keys, provider tokens, and privileged Supabase credentials in server-only code and configuration. Validate OAuth responses and callback destinations before using them.
- Isolate untrusted HTML so it cannot execute with application privileges. Review these boundaries when changing previews, auth, persistence, or external integrations.

## Comments, dependencies, and formatting

- Explain the reason for a non-obvious constraint, security assumption, provider limitation, business rule, or intentional compatibility exception. Record longer-lived work in the technical debt register planned for Phase 1.6.
- Use npm and maintain the [frontend](../frontend/package-lock.json) and [backend](../backend/package-lock.json) lockfiles. Justify each dependency and keep upgrades scoped to the task.
- Prettier formats the scoped files, ESLint checks code quality and framework rules, and TypeScript checks types. Use [the Prettier config](../frontend/.prettierrc.json), [the ignore file](../frontend/.prettierignore), [ESLint config](../frontend/eslint.config.mjs), [EditorConfig](../.editorconfig), and [Git attributes](../.gitattributes). Keep formatter exceptions local and document why the original behavior requires one.

## Verification

Run these commands from `frontend/` using the Node.js version supported by [`package.json`](../frontend/package.json).

| Command | Effect |
| --- | --- |
| `npm ci` | Installs the pinned dependencies into `node_modules`. |
| `npm run dev` | Starts the development server and writes local build artifacts. |
| `npm run lint` | Checks code without applying fixes. |
| `npm run typecheck` | Generates Next.js route types and checks TypeScript without emitting application JavaScript. |
| `npm run format` | Rewrites files in the configured formatter scope. Review the resulting diff. |
| `npm run format:check` | Checks that same scope without changing source. |
| `npm run build` | Creates production build artifacts. |
| `npm audit` | Checks the dependency tree against npm advisories. |

For feature changes, verify the normal entry point and relevant failure cases. Cover authorization, account isolation, and partially completed operations when they are affected. Use synthetic data and isolated services. See the [test suites](TESTING.md) and [CI checks](CI.md). Report the coverage and limits of the checks actually run.

## Examples and deferred follow-up

[`campaigns.ts`](../frontend/src/app/actions/campaigns.ts) uses a server action, verified user identity, and a database transaction for draft creation. [`templates.ts`](../frontend/src/app/actions/templates.ts) normalizes template input and returns expected errors. [`use-mobile.jsx`](../frontend/src/hooks/use-mobile.jsx) shows a focused shared hook. The [Gmail callback](../frontend/src/app/api/auth/gmail/callback/route.ts) and [token encryption helper](../frontend/src/lib/gmail/token-encryption.ts) illustrate route and integration placement, with the security gaps below still open. The browser and server Supabase clients have separate entry points in [`lib/supabase/`](../frontend/src/lib/supabase/).

| Finding | Convention and follow-up |
| --- | --- |
| ARCH-001 · Incomplete TypeScript coverage | Use strict TypeScript for new modules and migrate JS during feature refactors. |
| ARCH-002 · Duplicated auth helpers | Preserve server-side checks and unify shared verification during approved auth work. |
| ARCH-003 · Missing Supabase database typing | Use accurate data contracts when the Supabase data-access boundary is reviewed. |
| ARCH-004 · Weak campaign update typing | Give the update payload a domain type during campaign work. |
| ARCH-005 · Incomplete Unlayer typing | Use the editor's supported types when the [Unlayer wrapper](../frontend/src/components/templates/unlayer-email-builder.jsx) is reviewed. |
| ARCH-006 · Multiple `TemplateForm` responsibilities | Separate coordination, editor state, and persistence where justified during [template](../frontend/src/components/templates/template-form.jsx) work. |
| ARCH-007 · Potentially unused modules | Verify entry points and consumers during feature cleanup before retiring code. |
| ARCH-008 · Inconsistent imports | Apply the alias policy as modules are touched. |

The security requirements above remain targets for the application. Open findings are SEC-001 (missing Gmail OAuth state validation), SEC-002 (unsandboxed stored HTML previews), SEC-003 (browser-accessible encrypted OAuth token columns), SEC-004 (historical hardcoded encryption fallback), SEC-005 (unused privileged environment credentials), SEC-006 (potential authentication open redirect), and SEC-007 (weak authentication input validation). SEC-006 and SEC-007 are targeted for Phase 3, with SEC-007 severity still under investigation.
