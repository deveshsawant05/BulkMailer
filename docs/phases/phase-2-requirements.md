# BulkMailer — Phase 2: Centralized Express.js Backend Foundation

## 1. Context initialization

Read:

- AGENTS.md
- README.md
- docs/PROJECT_STATUS.md
- docs/ARCHITECTURE.md
- docs/CONVENTIONS.md
- docs/ROADMAP.md
- docs/SECURITY.md
- docs/SECURITY_FINDINGS.md
- docs/TECHNICAL_DEBT.md
- docs/TESTING.md
- docs/CI.md

Read other documentation and source only when relevant.

The approved Phase 1 checkpoint is 5f208bc on local main. Phase 1 passed 39 automated tests on Windows and isolated Debian Linux.

Hosted CI and authenticated provider workflows remain unverified.

BulkMailer remains offline and contains no existing database records.

Follow all permanent repository instructions.

Do not load entire previous conversation histories.

## 2. Objective

Establish a standalone Express.js backend as the foundation of BulkMailer's future centralized business logic, authorization, database access and external integrations.

This phase establishes infrastructure and trust boundaries. It does not migrate all existing business functionality.

Preserve the existing Next.js application, UI, routes, database schema and functional capabilities.

## 3. Approved architectural decisions

- Express.js 5 with strict TypeScript.
- Node.js version aligned with the existing Phase 1 CI runtime.
- npm with an independent backend package and lockfile.
- Modular monolith, not microservices.
- REST API with /api/v1/ versioning.
- Next.js acting as a thin Backend for Frontend for ordinary application API requests.
- Express independently verifies Supabase user access tokens.
- Supabase Auth and PostgreSQL remain the approved providers.
- Future backend hosting on EC2 behind Nginx.
- Future Docker Compose deployment.
- Workers eventually communicate through authenticated backend interfaces.
- Existing frontend business logic remains temporarily until its relevant feature migration.

Use these recommended tools where justified:

- Express.
- Zod for runtime validation.
- Helmet for security headers.
- Pino for structured logging.
- Supabase JavaScript SDK for identity verification.
- Supertest for HTTP integration testing.
- Node.js test runner.
- OpenAPI for API contract documentation.

Verify maintained compatible versions before installation. Pin newly introduced direct dependencies to exact versions.

Do not introduce unnecessary dependencies, custom frameworks, ORM systems or dependency injection containers.

## 4. Execution authorization

Complete Phase 2 sequentially without requesting routine approval between implementation batches.

You may:

- Modify local repository files within the approved scope.
- Install justified dependencies.
- Access official technical documentation and public package registries.
- Run isolated local tests and Docker containers.
- Create meaningful local checkpoint commits.
- Update documentation and CI configuration.

You may not:

- Push or deploy.
- Access Vercel CLI, hosted Supabase, Google Cloud, AWS or private remote APIs.
- Read or modify real credentials unnecessarily.
- Change the database schema.
- Rewrite Git history or discard user changes.
- Send real emails.
- Implement Phase 3 or later functionality.

Stop for material architectural conflicts, security blockers or decisions that require owner approval.

## 5. Phase 2.0 — Baseline and documentation omissions

Verify:

- Local main and current HEAD.
- Clean working tree.
- Phase 1 checkpoints.
- Existing npm and Node.js configuration.
- Existing test infrastructure.

The owner reported that the following documents are missing:

- docs/HANDOFF.md
- docs/PRODUCT_REQUIREMENTS.md

Verify their absence and create them if missing.

HANDOFF.md must be a compact session initialization document, approximately 1,000–2,000 tokens, linking to authoritative documentation instead of duplicating it.

PRODUCT_REQUIREMENTS.md must distinguish approved requirements, implemented functionality, planned functionality and undecided requirements.

Known product requirements include:

- Individual-focused bulk email SaaS.
- Email/password and Google application authentication.
- Separate Gmail sender authorization.
- Free Gmail API-based delivery, subject to applicable product and provider limits.
- Standard and visual template editors, with Tiptap and Unlayer as the intended direction.
- Reusable templates and recipient-specific personalization.
- Future CSV-based recipient import.
- Future per-recipient attachment support.
- Campaign drafting and future scheduling and delivery.
- Premium Amazon SES delivery using managed BulkMailer sender identities and verified reply-to addresses.
- Optional customer-verified sender domains in a future phase.
- Individual subscriptions rather than organization-wide subscriptions.
- Future analytics.
- Optional future MCP integration.

Do not invent pricing, quota values, attachment limits, subscription rules, campaign state transitions or other unresolved requirements.

Update AGENTS.md with context-efficient session initialization instructions:

- Read HANDOFF.md and PROJECT_STATUS.md first.
- Load additional documents only when relevant.
- Preserve new decisions and verification evidence in repository documentation.
- Update the handoff before completing major tasks.

Verify whether docs/phases/ contains the Phase 1 completion report. If absent, reconstruct a concise evidence-based report from available repository documentation and Git history without fabricating results.

Commit documentation corrections separately.

## 6. Phase 2.1 — Backend application foundation

Create an independent backend/ npm application.

Use a clear structure with actual responsibilities, broadly resembling:

backend/
  src/
    app.ts
    server.ts
    config/
    middleware/
    modules/
      health/
      auth/
    lib/
  tests/
  package.json
  package-lock.json
  tsconfig.json
  .env.example
  README.md

Do not create empty future feature modules.

Separate Express application construction from network listener startup so HTTP integration tests can instantiate the application without opening a persistent production listener.

Requirements:

- Strict TypeScript.
- Reproducible npm installation.
- A production compilation output.
- Predictable development and production startup.
- ESLint and Prettier consistent with repository conventions.
- Cross-platform commands.
- Graceful shutdown on supported process termination signals.
- Appropriate HTTP server timeouts.
- No production secrets required merely to compile.
- No real provider requests during application initialization.

Provide appropriate scripts for dev, start, build, lint, typecheck, format, format:check and test.

Do not introduce npm workspaces or additional monorepo orchestration.

## 7. Phase 2.2 — Configuration and security middleware

Implement centralized, typed backend configuration.

Potential variables include:

- PORT
- HOST, if needed
- SUPABASE_URL
- SUPABASE_PUBLISHABLE_KEY
- LOG_LEVEL, if needed

Use only variables with actual responsibilities.

Requirements:

- Validate required runtime configuration.
- Reject invalid ports, unsafe URLs and privileged Supabase keys.
- Reuse or faithfully preserve the existing public-key classification safeguards.
- Avoid unnecessary duplication between frontend and backend validation.
- Provide a placeholder-only backend/.env.example.
- Add a narrow Git ignore exception for that example.
- Keep actual backend environment files ignored.
- Never print configuration values.
- Bind to a safe local interface by default.
- Allow explicitly configured container-compatible binding when needed.
- Do not introduce a Supabase service-role key or direct database credential.

Implement appropriate Express security controls:

- Helmet.
- Disable X-Powered-By.
- Explicit JSON request size limits on routes accepting JSON.
- Safe request parsing and malformed-input handling.
- Centralized error handling.
- JSON 404 responses.
- Consistent request identifiers.
- No permissive CORS configuration.
- No automatic cookie-based backend authentication.
- No global trust proxy setting of true.
- Keep proxy trust disabled until deployment topology is explicitly configured.

Document rate-limiting requirements. Implement a narrowly scoped, tested control if appropriate for the introduced authenticated endpoint. Do not pretend an in-memory limiter provides distributed or production-grade protection.

Production Nginx configuration, trusted proxy topology and deployment-level abuse protection remain deferred.

References:

https://expressjs.com/en/advanced/best-practice-security/
https://expressjs.com/en/security/proxies/
https://expressjs.com/en/5x/guide/error-handling/

## 8. Phase 2.3 — API conventions

Establish a small, consistent REST API contract.

Recommended success response:

{
  "data": {}
}

Recommended error response:

{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid request."
  },
  "requestId": "..."
}

Use appropriate HTTP status codes rather than returning HTTP 200 for failures.

Establish conventions for:

- API versioning.
- Request validation.
- Stable error codes.
- Response DTOs and explicit field selection.
- Authentication errors.
- Authorization errors.
- Missing resources.
- Unexpected failures.
- Dependency unavailability.
- Future pagination.

Do not implement unused pagination machinery or generic repository abstractions.

Central error handling must:

- Safely handle synchronous and asynchronous failures.
- Avoid returning stack traces.
- Avoid leaking provider responses, credentials, request headers or database internals.
- Preserve meaningful HTTP status semantics.
- Handle malformed JSON and oversized requests.
- Avoid exposing arbitrary exception messages.

Use structured logging with explicitly safe fields.

Never log authorization headers, cookies, OAuth codes, tokens, encryption keys, arbitrary request bodies or complete provider error objects.

Verify redaction using synthetic canaries.

Document implemented endpoints using a minimal OpenAPI specification. Avoid adding a publicly exposed interactive documentation endpoint unnecessarily.

## 9. Phase 2.4 — Authentication boundary foundation

Keep existing Supabase application authentication and Next.js session handling unchanged.

Implement a backend authentication boundary using:

Authorization: Bearer <Supabase user access token>

Express must independently verify the supplied token using the configured Supabase project and a supported Supabase SDK verification method.

Prefer the straightforward getUser(token) approach initially if appropriate for the current project and SDK. Document its network dependency and the future option of validated JWT claims through supported methods.

Requirements:

- Reject missing, malformed, expired and invalid credentials.
- Reject anonymous or non-user credentials where user authentication is required.
- Verify identity against the configured trusted project.
- Never rely on JWT decoding alone.
- Never trust client-supplied user IDs, roles or forwarded identity headers.
- Derive authenticated identity from the verified provider response.
- Do not share mutable authenticated Supabase client state across requests.
- Fail closed when identity cannot be established.
- Distinguish invalid credentials from temporary provider unavailability.
- Never log bearer tokens.
- Do not expose refresh tokens to the backend.
- Do not introduce a custom JWT issuer.
- Do not introduce permanent shared API secrets as a substitute for user authentication.

Use local stubs or dependency injection limited to testable provider boundaries.

Mocks must not become available through production runtime switches.

Test missing credentials, forged identity headers, malformed tokens, rejected tokens, expired-token outcomes, provider unavailability and valid synthetic authenticated requests.

Do not claim mocked identity verification establishes live Supabase integration.

References:

https://supabase.com/docs/guides/auth/jwts
https://supabase.com/docs/reference/javascript/auth-getclaims
https://supabase.com/docs/guides/auth/server-side/creating-a-client

Full authentication lifecycle, authorization policies, auth redirect remediation and signup validation remain Phase 3 responsibilities.

## 10. Phase 2.5 — Initial endpoints

Implement only a minimal useful API foundation.

### Health endpoint

GET /health

Requirements:

- Indicates that the backend process is running.
- Returns minimal non-sensitive information.
- Does not expose environment values, infrastructure details or dependency credentials.
- Does not require authentication.
- Does not falsely claim database or provider health.

### Authenticated identity endpoint

GET /api/v1/me

Requirements:

- Requires independently verified user authentication.
- Returns a minimal explicit DTO containing the verified user identifier.
- Does not return raw Supabase user records.
- Does not return tokens, metadata or unnecessary personal information.
- Cannot be accessed using forged identity headers.
- Uses appropriate cache prevention.

This endpoint exists to verify the authenticated backend boundary. It is not a new user-facing profile feature.

Do not add CRUD endpoints for existing product features yet.

## 11. Phase 2.6 — Frontend-to-backend communication foundation

Create a minimal server-only API client inside the Next.js frontend.

Recommended location:

frontend/src/lib/backend/

Introduce a server-only backend base URL configuration.

Requirements:

- Do not use a NEXT_PUBLIC_ backend URL variable for this communication path.
- Validate the backend base URL.
- Require HTTPS outside approved loopback development or isolated testing.
- Use fixed application endpoint paths.
- Never implement an arbitrary URL-forwarding proxy.
- Obtain the current user's access token through the existing trusted server-side session mechanism.
- Use the session token for transmission, not unverified session metadata as proof of authorization.
- Send the access token through the Authorization header.
- Never forward refresh tokens.
- Never forward all incoming browser headers.
- Configure explicit request timeouts.
- Prevent authenticated response caching.
- Validate expected response structure.
- Handle backend unavailability safely.
- Never automatically retry non-idempotent operations.
- Prevent accidental client imports.

Express must independently verify every protected request regardless of frontend checks.

Verify communication using an isolated backend and synthetic authentication fixtures.

Do not expose unnecessary public Next.js proxy routes solely for testing.

The API client must not become an eager startup dependency that breaks existing frontend functionality when the backend is absent.

Do not migrate existing template, Gmail, campaign or dashboard operations during this phase.

Document which existing direct Supabase paths remain and their intended migration phases.

The future database permission design must prevent direct browser access from bypassing centralized business authorization. That remains a Phase 4 requirement.

Reference:

https://nextjs.org/docs/app/guides/backend-for-frontend

## 12. Phase 2.7 — Automated tests

Establish reproducible backend tests using the existing repository testing conventions.

Required coverage:

- Valid, missing and malformed configuration.
- Privileged Supabase credential rejection.
- Health endpoint.
- Unknown routes.
- Security response headers.
- Malformed JSON and request size handling where applicable.
- Centralized asynchronous error handling.
- Safe error responses.
- Authentication rejection cases.
- Forged identity headers.
- Valid synthetic authenticated identity.
- Provider failure handling.
- Sensitive log and response canaries.
- Frontend API client server-only boundary.
- Frontend API client timeout and unavailable-backend handling.
- Frontend-to-backend communication with isolated fixtures.
- Backend-independent operation of existing frontend functionality.

Do not add artificial production endpoints solely to exercise middleware tests.

Use test-specific application instances and local fixtures.

Do not use actual credentials or hosted providers.

Run all backend checks and all existing Phase 1 frontend suites.

The database schema must remain unchanged.

Maintain Windows and Linux compatibility. Report any platform verification gaps.

## 13. Phase 2.8 — Backend CI

Create .github/workflows/backend-ci.yml.

Follow the established Phase 1 workflow standards.

Requirements:

- Relevant pushes to main.
- Manual dispatch.
- Backend path filtering.
- Include relevant root configuration changes.
- Independent backend npm installation.
- Lint, typecheck and formatting verification.
- Automated tests.
- Production build.
- Fresh dependency audit.
- High and critical vulnerability enforcement consistent with Phase 1.
- Verified immutable GitHub Action commit pins.
- Least-privilege permissions.
- No actual credentials.
- No deployment steps.

Preserve repository-wide secret scanning.

Where frontend-to-backend contract tests require both services, ensure changes to either relevant service trigger the necessary integration verification.

Do not blindly rebuild every service for unrelated changes.

Do not push or dispatch hosted workflows.

## 14. Phase 2.9 — Documentation and final verification

Update relevant repository documentation:

- README.md
- AGENTS.md, where necessary
- docs/HANDOFF.md
- docs/PRODUCT_REQUIREMENTS.md
- docs/ARCHITECTURE.md
- docs/PROJECT_STATUS.md
- docs/CONVENTIONS.md
- docs/SECURITY.md
- docs/SECURITY_FINDINGS.md
- docs/TECHNICAL_DEBT.md
- docs/TESTING.md
- docs/CI.md
- docs/decisions/
- docs/phases/

Document the actual backend architecture and communication flow.

Explain:

- Backend startup and local setup.
- Configuration requirements.
- API contracts.
- Authentication boundary.
- Middleware responsibilities.
- Frontend API client.
- Current and future data-access ownership.
- Existing legacy frontend paths.
- Testing commands.
- CI triggers.
- Known limitations.
- Deferred decisions.

Preserve SEC-001 through SEC-009 and ARCH-001 through ARCH-008.

Do not falsely mark existing findings resolved because a new backend foundation exists.

Record additional findings with evidence if discovered.

Store the approved Phase 2 requirements and detailed completion report under docs/phases/.

Update HANDOFF.md with the final checkpoint and immediate next steps.

## 15. Acceptance criteria

Phase 2 is locally complete only when:

- Standalone Express backend installs, builds, starts and shuts down correctly.
- Strict TypeScript, lint and formatting checks pass.
- Configuration rejects unsafe inputs.
- Authentication middleware independently verifies identity through the approved provider interface.
- Protected endpoints fail closed.
- Forged identity headers are rejected.
- API errors and logs do not expose synthetic secrets.
- Frontend API client communicates correctly with an isolated backend.
- Existing frontend remains usable without the backend where no migrated functionality requires it.
- Existing UI and product functionality remain unchanged.
- All existing mandatory frontend tests pass.
- All new mandatory backend tests pass.
- Database schema remains unchanged.
- Dependency and secret checks pass according to repository policy.
- Backend CI is configured and locally reviewed.
- Documentation accurately reflects the implementation.
- Recoverable local commits exist.
- No unauthorized remote access, push or deployment occurred.

Hosted authentication and CI execution must remain UNVERIFIED unless separately authorized and actually tested.

## 16. Explicit exclusions

Do not implement:

- Complete authentication redesign.
- Signup or login redesign.
- Database schema redesign.
- Production service-role database access.
- Existing feature migration beyond the approved API foundation.
- Gmail OAuth security remediation.
- Gmail token storage redesign.
- Template preview remediation.
- Tiptap integration.
- Campaign lifecycle redesign.
- Redis or BullMQ.
- Worker services.
- Email delivery.
- Amazon SES.
- Subscriptions.
- Production Docker Compose or Nginx configuration.
- AWS deployment.
- Vercel configuration changes.
- MCP.
- UI redesign.

Do not begin Phase 3.

## 17. Completion reporting

Maintain separate local checkpoints for meaningful implementation batches.

Store the detailed report at an appropriate path under docs/phases/.

Return a concise conversational report containing:

1. Overall completion status.
2. Final Git checkpoint and working-tree status.
3. Checkpoint commits.
4. Final backend directory structure.
5. Selected dependencies and justification.
6. Implemented endpoints and API contract.
7. Authentication and frontend communication boundaries.
8. Automated test counts and actual results.
9. Existing frontend regression results.
10. Dependency and secret scan results.
11. New and existing security findings.
12. CI verification status.
13. Remaining limitations and owner actions.
14. Acceptance criteria marked PASS, FAIL, BLOCKED or UNVERIFIED.
15. Paths to the detailed report and updated handoff.

Do not return an unnecessarily large conversational report. Keep full evidence in the repository.

## Start

Verify checkpoint 5f208bc, correct the missing handoff documentation, and execute the approved Phase 2 implementation sequentially.

Stop after completing Phase 2 or encountering a material blocker requiring owner approval.