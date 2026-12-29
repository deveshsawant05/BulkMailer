# BulkMailer — Phase 3: Authentication and Authorization

The rest of this file is the historical Phase 3 brief. The final owner decision replaces the historical code-based signup verification and email-code sign-in requirements below. Current behavior is link-based signup verification, Google or password sign-in, and link-based recovery. [Current setup](../AUTH_DEPLOYMENT.md)

## 1. Context and scope

Read AGENTS.md, docs/HANDOFF.md, docs/PROJECT_STATUS.md, docs/PRODUCT_REQUIREMENTS.md and the relevant architecture, security, UI/UX and testing documentation.

The approved checkpoint is 9956efb on local main.

Phase 2 established an Express 5 backend, independent Supabase identity verification, a server-only Next.js API client and automated tests.

BulkMailer remains offline and has no existing database records.

Before implementation, explain the Phase 2 backend test-count difference: 17 Windows tests versus 18 Linux tests. Record the reason using actual test evidence.

Complete Phase 3 sequentially with meaningful local checkpoint commits. Follow permanent repository instructions. Do not request routine approvals for decisions covered by this prompt.

Do not push, deploy or access hosted Supabase, Google Cloud, Vercel, AWS or other connected infrastructure without explicit approval.

Public technical documentation, package registries and isolated local Docker testing are authorized.

## 2. Approved functional requirements

- Public self-service registration.
- Email/password authentication.
- Passwordless six-digit email OTP login.
- Google OAuth authentication through Supabase.
- Google registration must not require a password.
- Email registration requires first name, last name, email and password.
- Email registration requires six-digit email verification.
- Password recovery uses an email reset link.
- Minimum password length is eight characters.
- Multiple device sessions are allowed.
- Standard logout affects the current session.
- Provide a separate logout-all-devices operation.
- MFA is deferred for regular users.
- Redesign authentication pages.
- Preserve unrelated application functionality and UI.

Use Supabase Auth as the identity provider. Do not implement a custom authentication system.

## 3. Authentication architecture

Preserve the Next.js SSR authentication and session-management architecture where appropriate.

Express remains responsible for independently verifying user identity and enforcing backend authorization.

Requirements:

- Use supported Supabase SDK authentication methods.
- Maintain request-scoped server clients.
- Never trust unverified session metadata as authorization evidence.
- Never trust client-supplied user IDs, roles or ownership identifiers.
- Never derive authorization from editable user metadata.
- Require verified email identity for protected functionality.
- Preserve user-scoped Supabase access and RLS.
- Preserve the Express authentication boundary.
- Distinguish unauthenticated requests, unauthorized requests and provider failures.
- Do not move all authentication operations into Express merely for architectural symmetry.
- Consolidate duplicated authenticated-user helpers where appropriate.
- Keep request-specific identity and session state isolated.

Review all existing protected pages, server actions, route handlers and backend endpoints.

Route protection in the Next.js proxy is not sufficient authorization for server operations.

Do not implement a new role-management system, organization permissions or administrator authentication.

## 4. Authentication UI redesign

Redesign the authentication experience using the existing BulkMailer visual identity and suitable existing UI components.

Required screens:

- Login.
- Registration.
- Email verification.
- Passwordless OTP request and verification.
- Forgot password.
- Reset password.
- Authentication callback and recovery error states.

The login screen must provide:

- Continue with Google.
- Email address.
- Password.
- Password visibility control.
- Sign-in button.
- Forgot password link.
- Sign in with an email code alternative.
- Registration link.

Password-based login is the default email login form. Passwordless authentication is an explicit alternative.

When switching methods, preserve the entered email address where safe. Do not unnecessarily retain password values.

The registration screen must provide:

- Continue with Google.
- First name.
- Last name.
- Email address.
- Password.
- Password guidance.
- Password visibility control.
- Create account button.
- Existing-account sign-in link.

Do not require users to enter their password twice by default. Provide visibility and clear password guidance instead.

Do not require Google users to complete the email/password registration form.

Use provider-supplied name information where available. Do not invent missing names or treat display metadata as trusted identity attributes. Do not block Google authentication solely because optional profile metadata is missing.

Follow Google's approved button branding.

Design requirements:

- Clean, professional and consistent layouts.
- Responsive mobile and desktop presentation.
- WCAG 2.2 AA as the accessibility target.
- Visible keyboard focus.
- Semantic labels and accessible error associations.
- Appropriate autocomplete attributes.
- Support password managers, pasting and OTP autofill.
- Clear loading, success and error states.
- Prevent duplicate form submissions.
- Preserve non-sensitive form input after recoverable errors.
- Avoid unnecessary animations, distractions and modal dialogs.
- Avoid revealing account existence through different error states.

Reuse existing components and dependencies where appropriate.

Do not redesign the landing page, dashboard, templates or campaigns.

References:

https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication-minimum

https://developers.google.com/identity/branding-guidelines

https://www.nngroup.com/articles/ten-usability-heuristics/

## 5. Email/password registration

Implement registration using Supabase signUp.

Validate all submitted data at runtime.

Requirements:

- Validate first name and last name as bounded Unicode text.
- Support legitimate names containing spaces, apostrophes and hyphens.
- Validate email address format.
- Avoid provider-specific email rewriting.
- Validate password according to the approved policy.
- Reject unexpected FormData types, duplicate or ambiguous fields and malformed metadata.
- Explicitly allowlist permitted registration metadata.
- Never accept role, privilege, subscription or ownership fields from registration metadata.
- Do not parse arbitrary client JSON and forward it directly to Supabase.
- Do not store passwords in application tables, logs or browser persistence.

Use the existing metadata conventions where appropriate.

After signup, guide the user to the email verification screen.

Do not allow an unverified email/password account into protected functionality.

Configure email confirmation in the isolated Supabase environment. Document the equivalent hosted configuration as a release requirement.

Handle duplicate registrations with safe, non-enumerating responses.

## 6. Email verification and passwordless authentication

Use Supabase-generated email OTPs.

Approved configuration:

- Six-digit codes.
- Recommended expiration: 10 minutes.
- Resend cooldown: 60 seconds.
- Single-use verification.
- Provider-enforced verification and sending limits.

Confirm the exact configuration options supported by the installed Supabase version.

Document that shared OTP expiration settings may also affect password recovery links.

Implement distinct registration verification and passwordless login flows using the appropriate SDK verification types.

For passwordless login:

- Use signInWithOtp with shouldCreateUser: false.
- Do not intentionally create accounts from the login screen.
- Verify the received code through Supabase.
- Permit passwordless login for existing verified accounts, including Google-created accounts where supported.
- Do not require the user to remember their original registration method.

Test actual provider behavior for Google-created accounts, unconfirmed accounts and nonexistent accounts. If provider limitations prevent an approved flow, report the conflict instead of implementing insecure custom account linking.

Use a single accessible OTP input or a properly accessible segmented component supporting full-code paste and autofill.

Provide:

- Masked destination email display.
- Change-email option.
- Resend cooldown.
- Clear verification action.
- Safe invalid-code feedback.
- Expired-code recovery.
- Rate-limit feedback.

Client-side countdowns are UX features, not security controls.

Do not generate, store or verify OTP secrets in custom application tables.

Do not claim shouldCreateUser: false prevents direct callers from invoking other Supabase signup APIs. Provider-level registration behavior must be assessed separately.

If preventing incomplete direct-API-created accounts requires additional provider hooks, database changes or mandatory onboarding, record the gap and request approval rather than silently changing the data model.

Reference:

https://supabase.com/docs/guides/auth/auth-email-passwordless

## 7. Google authentication

Retain Google application authentication through Supabase using its supported OAuth and PKCE flow.

Requirements:

- No BulkMailer password required.
- Request only identity-related Google scopes.
- Do not request Gmail sending permission.
- Do not request unnecessary Google offline access.
- Use a fixed trusted callback.
- Verify authorization-code exchange.
- Handle cancellation, denied consent and provider failures.
- Do not expose Google provider tokens through application responses or logs.

Use Supabase-supported verified identity linking.

Test and document expected behavior when:

- An email/password user later signs in through Google.
- A Google-created user requests an email sign-in code.
- An existing account attempts another registration using the same email.
- Google does not provide expected display metadata.

Do not implement application-managed account merging based on matching email strings.

Do not enable arbitrary manual account linking.

Keep SEC-001 and the separate Gmail sender authorization routes unchanged. Gmail sender authorization security belongs to Phase 5.

References:

https://supabase.com/docs/guides/auth/social-sign-in/auth-google

https://supabase.com/docs/guides/auth/auth-identity-linking

## 8. Password policy

Enforce the approved minimum of eight characters for registration and password reset.

Record this as an owner-approved departure from the NIST recommendation of 15 characters for single-factor passwords.

Requirements:

- Permit passphrases.
- Support a maximum of at least 64 characters where compatible with provider limits.
- Verify Supabase bcrypt byte-length limitations.
- Do not silently truncate passwords.
- Do not trim or modify supplied passwords.
- Avoid arbitrary composition rules.
- Support Unicode within verified provider constraints.
- Permit password managers, autofill and paste.
- Provide clear length requirements before submission.
- Enable compromised-password rejection through supported provider configuration where available.
- Do not transmit passwords to unapproved external checking services.
- Do not force periodic password changes without a security reason.

Enforce the minimum password length through Supabase Auth configuration as well as application validation.

Do not apply registration-length requirements to the login form in a manner that prevents legitimate existing credentials from being submitted.

If the hosted plan does not support a desired password protection feature, document the limitation and required release decision.

References:

https://pages.nist.gov/800-63-4/sp800-63b.html

https://supabase.com/docs/guides/auth/password-security

## 9. Password recovery

Implement email-link password recovery using supported Supabase SSR flows.

Requirements:

- Provide a generic response to recovery requests.
- Do not disclose whether an account exists or its authentication provider.
- Use a dedicated trusted recovery destination.
- Verify the recovery token or authorization exchange.
- Reject expired, malformed and replayed recovery credentials.
- Allow password reset only in an appropriately verified recovery context.
- Do not treat an arbitrary authenticated session or client-supplied recovery flag as proof of a recovery request.
- Bind any application recovery state to the verified identity and session.
- Keep recovery credentials out of logs and analytics.
- Remove sensitive URL parameters as soon as practical.
- Prevent caching of recovery pages.
- Protect against referrer leakage.
- Enforce the approved password policy.
- Require fresh login after successful recovery.
- Revoke existing refresh sessions using supported provider behavior.

Use the supported Supabase recovery token-hash or PKCE mechanism appropriate to the actual SSR architecture.

Prefer a scanner-resistant recovery landing page with explicit user confirmation before consuming a single-use token, if supported by the chosen flow.

Test recovery links opened in the original browser and a different browser. Document any deliberate PKCE browser-binding limitation.

Google-created users must never be forced to establish passwords. If Supabase permits a verified email recovery flow to establish a password for such users, document and test that behavior rather than creating a custom bypass.

Do not claim an application-only recovery restriction also controls the public Supabase Auth API.

Reference:

https://supabase.com/docs/guides/auth/passwords

## 10. SEC-006 — Authentication redirect remediation

Remediate the existing unchecked next parameter and forwarded-host risk.

Establish a validated trusted application origin using explicit server configuration.

Requirements:

- Production requires an explicitly configured HTTPS origin.
- Permit appropriate loopback origins for local testing.
- Do not derive trusted origins from arbitrary Host or X-Forwarded-Host values.
- Use a safe default authenticated landing route.
- Accept only explicitly permitted internal redirect destinations.
- Reject external URLs, protocol-relative destinations, unsafe schemes, malformed encoding and ambiguous path normalization.
- Prevent redirect loops.
- Prevent authentication and recovery callback confusion.
- Apply the redirect policy consistently across login, signup, OTP verification, Google callback and recovery.

Test direct and encoded malicious inputs, including backslashes, double encoding, unexpected ports and hostile forwarded headers.

Review Supabase redirect allowlist requirements.

Preserve existing legitimate callback routes wherever practical.

Any new environment variable must be documented in the placeholder-only environment example and validated without breaking unrelated application builds.

## 11. SEC-007 — Runtime authentication input validation

Replace unsafe FormData assertions and arbitrary parsed metadata with explicit runtime validation.

Use Zod if appropriate and compatible with the existing dependency strategy.

Validate all newly introduced and existing authentication operations:

- Registration.
- Password login.
- OTP request.
- OTP verification.
- Resend.
- Password recovery.
- Password reset.
- Redirect destinations.
- Logout scope.
- Callback parameters.

Return controlled error responses.

Never expose raw provider responses, stack traces, credentials or sensitive metadata.

Test malformed, missing, duplicate, oversized and unexpected inputs.

## 12. Sessions, logout and authorization

Allow multiple independent device sessions.

Implement:

- Current-device logout using explicit local scope.
- Separate logout-all-devices action using global scope.
- Appropriate confirmation for logout-all.
- Session refresh using supported Supabase SSR mechanisms.
- Consistent protected-route behavior.
- Safe recovery from expired sessions.
- Prevention of publicly cached authenticated responses.

Do not present successful global logout when provider revocation failed.

Document the remaining lifetime of already-issued access tokens.

Do not implement a custom session store, JWT issuer or Redis-based session blacklist.

Review cookie attributes and existing Supabase SSR behavior. Do not arbitrarily force HttpOnly settings incompatible with the existing supported browser-client architecture.

Never persist additional copies of session tokens.

Protect cookie-authenticated state-changing operations against CSRF.

Use POST for logout and other mutations. Apply Next.js Server Action protections and explicit trusted-origin checks where necessary for route handlers.

Do not configure broad allowedOrigins or permissive backend CORS.

Provider callbacks requiring GET are protocol-specific exceptions and must be validated.

Preserve Express getUser-based identity verification and explicit response DTOs.

## 13. Authentication abuse protection

Review Supabase's provider-level protections for:

- Password guessing.
- Credential stuffing.
- OTP sending.
- OTP verification.
- Signup abuse.
- Password recovery abuse.
- Email flooding.

Use provider-enforced controls, because the public Supabase Auth API cannot be protected solely by frontend countdowns or Next.js middleware.

Prevent account enumeration through safe application responses. Test known and unknown email cases and document remaining provider-level differences.

Provide application-level request limits where technically justified.

Do not introduce Redis or pretend an in-memory limiter is production-grade distributed protection.

Assess Supabase CAPTCHA support and implement a maintained provider-compatible integration if feasible without real credentials.

CAPTCHA activation and production SMTP configuration must be separately documented and authorized.

Never silently bypass configured CAPTCHA protection.

Record production abuse-protection prerequisites and release blockers.

References:

https://supabase.com/docs/guides/auth/rate-limits

https://supabase.com/docs/guides/auth/auth-captcha

https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html

## 14. Authentication email templates

Create version-controlled Supabase-compatible email templates for:

- Signup verification code.
- Passwordless sign-in code.
- Password recovery link.

Requirements:

- Consistent BulkMailer branding.
- Clear purpose and instructions.
- Accessible, readable HTML.
- Appropriate expiration guidance.
- Clear warning for unrequested authentication emails.
- No unnecessary tracking pixels.
- No third-party scripts.
- No real secrets.

These are transactional authentication emails, not user-created campaign templates.

Store the local configuration and template files in an appropriate Supabase directory.

Document hosted template installation, confirmation settings, trusted redirect URLs, OTP configuration, password policy, session settings, rate limits, CAPTCHA and production SMTP requirements.

Do not modify hosted settings.

Do not assume the application already has production transactional email delivery.

## 15. Local authentication test environment

Historical Phase 3 requirements. The local provider fixture described in this section has been retired. Follow the [current testing guide](../TESTING.md) for hosted verification and offline automated tests.

Requirements:

- Synthetic users and credentials only.
- Dedicated disposable project resources.
- No real email delivery.
- No hosted database connections.
- Preserve existing Docker projects.
- Clean up only resources created by these tests.
- Pin and document relevant tooling versions.
- Do not modify supabase/schema.sql.
- Do not run database resets against existing environments.

Local Supabase configuration and authentication templates are within scope.

Test actual authentication lifecycle behavior rather than relying exclusively on mocked provider methods.

Live Google OAuth remains unverified unless explicitly authorized. Use mocks to verify application-side Google initiation and callback handling without claiming provider integration is proven.

Reference:

https://supabase.com/docs/guides/local-development/cli/config

## 16. Required automated verification

Extend existing test infrastructure.

Cover at minimum:

Registration and verification:
- Valid registration.
- Malformed names, email, password and metadata.
- Twelve-character minimum enforcement.
- Unverified account rejection.
- Successful email verification.
- Invalid, expired and replayed OTP.
- Resend behavior.
- Duplicate registration handling.

Authentication:
- Valid and invalid passwords.
- Passwordless login for an existing account.
- No intentional account creation from OTP login.
- Forged identity rejection.
- Google initiation and callback behavior using safe mocks.
- Expected identity-linking behavior where locally reproducible.

Recovery:
- Generic recovery-request feedback.
- Successful reset through a valid recovery link.
- Invalid, expired and replayed recovery credentials.
- Rejection of unauthorized reset attempts.
- Password policy enforcement.
- Old password rejection.
- Refresh-session revocation behavior.

Sessions and authorization:
- Multiple independent sessions.
- Current-device logout preserving another session.
- Global logout affecting refresh sessions.
- Expired and forged token rejection.
- Protected page and server-operation enforcement.
- Cross-account isolation.
- CSRF protection.
- Authenticated response cache prevention.

Security:
- Hostile redirect destinations.
- Host and forwarded-host manipulation.
- Malformed FormData.
- Sensitive logging and response canaries.
- Configuration validation.
- Provider error handling.
- Account-enumeration assessment.

UI:
- Desktop and mobile screenshots.
- Keyboard-only navigation.
- Accessible labels.
- Password visibility controls.
- Password-manager-compatible inputs.
- OTP paste and autofill-compatible markup.
- Loading, error and success states.
- No horizontal overflow.

Update existing authentication-specific visual tests to reflect the explicitly approved redesign.

Do not weaken unrelated regression checks.

Run all existing frontend, backend, cross-service and security suites.

Verify Windows and isolated Linux execution where practical.

Report actual pass, fail, skipped and unverified results.

## 17. CI and documentation

Extend CI for authentication integration tests where reproducible without hosted credentials.

If local Supabase lifecycle tests require a separate job, keep it straightforward and document the rationale.

Preserve path filtering, least-privilege permissions, action pinning, dependency auditing and repository-wide secret scanning.

Update relevant documentation:

- PRODUCT_REQUIREMENTS.md
- ARCHITECTURE.md
- SECURITY.md
- SECURITY_FINDINGS.md
- TECHNICAL_DEBT.md
- UI_UX.md
- TESTING.md
- CI.md
- PROJECT_STATUS.md
- HANDOFF.md
- Appropriate architecture decision records.

Store approved Phase 3 requirements and the detailed completion report under docs/phases/.

Keep HANDOFF.md compact.

Mark SEC-006 and SEC-007 resolved only where implemented and verified. Distinguish local remediation from pending hosted settings.

Address ARCH-002 through appropriate authentication helper consolidation.

Migrate affected first-party authentication modules to strict TypeScript where practical. Do not mass-convert unrelated JavaScript.

Preserve all other security findings.

## 18. Acceptance criteria

Phase 3 is locally complete only when:

- Approved authentication flows are implemented.
- Google registration does not require passwords.
- Email registration requires verification.
- Password and OTP login work through the approved provider architecture.
- Password recovery is securely implemented.
- Current-session and global logout behaviors are verified.
- Backend authorization remains independently enforced.
- SEC-006 and SEC-007 are remediated and locally verified.
- Redesigned authentication pages meet the approved UX requirements.
- Actual local Auth lifecycle tests pass.
- Unrelated application functionality is preserved.
- Existing mandatory tests pass.
- Database schema remains unchanged.
- Dependency and secret checks satisfy repository policy.
- Documentation accurately records current behavior and limitations.
- Recoverable local commits exist.

Hosted authentication, Google OAuth, production SMTP, provider settings and hosted CI must remain explicitly UNVERIFIED until actually tested.

## 19. Out of scope

- Gmail sender OAuth redesign.
- Database schema redesign.
- Service-role database architecture.
- New roles or organization permissions.
- Application administrator authentication.
- MFA implementation.
- Account deletion and email-change functionality.
- Full device-session management dashboard.
- Template or campaign redesign.
- Redis, BullMQ or workers.
- Email delivery.
- Premium subscriptions.
- AWS, Vercel or other hosted configuration changes.
- Production deployment.

Do not begin Phase 4.

## 20. Execution and reporting

Execute the approved work in meaningful local checkpoint batches:

1. Baseline and authentication audit.
2. Authentication validation and trusted redirect security.
3. Registration, passwordless login and recovery.
4. Session handling and authorization.
5. Authentication UI redesign and email templates.
6. Automated verification and CI.
7. Documentation and final review.

Stop only for material blockers or unapproved decisions.

Store detailed evidence in docs/phases/phase-3-completion.md.

Return a concise completion summary containing:

- Final checkpoint and working-tree status.
- Implemented authentication flows.
- Security remediation results.
- UI changes and screenshot locations.
- Local Auth integration test results.
- Existing regression results.
- Dependency and secret scan results.
- CI status.
- Remaining security findings.
- Hosted configuration requirements and owner actions.
- PASS, FAIL, BLOCKED or UNVERIFIED acceptance status.
- Updated handoff path.

Do not push, deploy or begin Phase 4.