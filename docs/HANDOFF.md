# Session handoff

Read this file and [project status](PROJECT_STATUS.md), then load only the documentation and source relevant to the approved task. Follow [AGENTS.md](../AGENTS.md). Use local `main`, preserve existing changes, and leave phase approval and material architecture decisions with the owner. Phase 3 started at `9956efb`. The [Phase 3 report](phases/phase-3-completion.md) lists implementation checkpoints and verification evidence.

BulkMailer is offline. Existing product paths cover reusable templates, Gmail sender authorization, campaign drafts, and basic dashboard statistics. Scheduling and delivery are pending. The owner reported an empty database. The [product requirements](PRODUCT_REQUIREMENTS.md) track scope and the [roadmap](ROADMAP.md) defines the phase sequence. The [security register](SECURITY_FINDINGS.md) records release blockers.

## Current boundary

Next.js uses request-scoped Supabase SSR for email registration, password sign-in, Google PKCE, recovery and session refresh. A single-use email link verifies registration. The application stages the signup link in an HttpOnly cookie and confirms it on POST without establishing a browser session. Google and email/password are the application sign-in options. Protected application actions get a verified provider identity and confirmed email on the server before using existing user-scoped queries. The Next proxy handles route access and cache controls. Express independently verifies the same constraints from a bearer token. Existing feature data paths still use the current grants and RLS.

Recovery uses a scanner-resistant confirmation page and a signed link and proof. It clears sensitive URL parameters before rendering and binds password reset to the verified user and session. Use the [authentication decision](decisions/0003-authentication-boundaries.md) for the exact authorization flow. The separate Gmail sender routes follow Phase 5.

Auth forms use native Next.js Server Action POSTs. Their native redirects carry display options only and keep passwords, codes and email addresses out of the URL. Keep this behavior during hydration and without JavaScript. The original landing page defines the shared Montserrat theme for future interfaces. Run the application with the owner's hosted Supabase project and normal Next.js startup. The disposable Auth fixture is test-only. The final Phase 3 corrections and verification documentation are included in the owner-authorized local checkpoint; use `git log -1` for its identifier. [Security register](SECURITY_FINDINGS.md), [UI and UX](UI_UX.md), [Phase 3 report](phases/phase-3-completion.md)

## Where to look

| Need | Authority |
| --- | --- |
| Current phase evidence and admissions | [Phase 3 report](phases/phase-3-completion.md), [baseline audit](phases/phase-3-baseline.md), and [approved requirements](phases/phase-3-requirements.md) |
| Configuration and running the apps | [README](../README.md), [backend guide](../backend/README.md), and [authentication release configuration](AUTH_DEPLOYMENT.md) |
| Data access, authorization, and migration | [Architecture](ARCHITECTURE.md), [database notes](DATABASE.md), and [security requirements](SECURITY.md) |
| Tests and CI triggers | [Testing](TESTING.md), [CI](CI.md), and [UI and UX](UI_UX.md) |
| Deferred work and coding rules | [Technical debt](TECHNICAL_DEBT.md) and [conventions](CONVENTIONS.md) |

## Verification and release

The hosted BulkMailer Auth project is configured for the development app at `http://127.0.0.1:3000`. The hosted minimum password length and application signup/reset validation are eight characters. The development auth pages canonicalize loopback entry URLs while server mutations still check the exact configured origin. Hosted URL Configuration includes the exact OAuth, signup verification and recovery destinations. The hosted reset email now uses the application's signed recovery link. The owner-approved account completed verification and recovery email delivery during finalization.

The final Phase 3 interface uses split login and signup screens and centered cards for email-link and security screens. Authentication remains on the existing Supabase and Next.js boundaries. Known provider failures return safe retry feedback and account-specific results keep neutral copy. The screenshot set is under `frontend/.test-work/phase-3-final-auth/`. The owner approved the UI. Hosted registration, confirmation, password login, Google callback, recovery/reset and scoped logout completed with the explicitly approved account and owner participation. Final Forgot Password left-card screenshots are under `frontend/.test-work/phase-3-finalization/`. [Phase 3 report](phases/phase-3-completion.md)

Use Node.js 24.15.0 and independent npm installs for both packages. Run the relevant frontend, backend and contract tests. The local Auth suite starts a unique disposable Supabase project and Mailpit, uses synthetic users, and tears down that project. Keep actual credentials private and perform authenticated-provider testing only with explicit authorization. See the report for operating-system coverage, browser screenshot paths, and hosted verification gaps.

Direct Supabase signup still allows incomplete profile metadata. Application signup requires first and last names and uses no display metadata for authorization. The provider-level enforcement decision remains open before release. Verify transactional delivery, provider abuse controls, and hosted CI through approved work.

## Next phase

Phase 4 requires separate approval. Its scope includes database grants, RLS, ownership tests, and preventing direct browser access from bypassing centralized business authorization. Prioritize SEC-003 for encrypted sender credential columns. Do not treat Phase 3 application checks as a change to existing database permissions. Later phases own Gmail sender security, template isolation, deployment and delivery.

Final verification on 2026-12-29 passed frontend (16 unit, 4 integration, 21 browser), backend (17), cross-service (7), compilation security (14), isolated Auth (8 including the parent), quality gates, both dependency audits, redacted secret scans and four CI static checks. The desktop landing difference is 38 arrow-glyph pixels caused by fallback scaling; restoring original fallback metrics in a browser-only diagnostic produced zero arrow differences. See the completion report for exact evidence and the remaining production release checks. Normal hosted development is running at `http://127.0.0.1:3000`; isolated test resources were cleaned up. No push, deployment or Phase 4 work occurred.
