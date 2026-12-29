# Phase 3 completion report

Final verification: 2026-12-29, Windows, Node.js 24.15.0 / npm 11.12.1. Phase 3 began at `9956efb`; the preceding implementation checkpoint is `e51b9f2`. The owner approved the authentication UI. Finalization preserves that interface and architecture, with one subsequent owner-requested correction: Forgot Password now also has the shared left brand card, including its sent state. No push, deployment or Phase 4 work is authorized.

## Approved behavior and corrections

- Registration collects first name, last name, email and password. Passwords require at least eight Unicode characters and no more than 72 UTF-8 bytes. The owner explicitly retained public email/password signup alongside Google.
- A single-use signup email link stages its token hash in an HttpOnly cookie and redirects to a clean confirmation page. A trusted-origin POST verifies the email without installing a browser session; the user then signs in.
- Login supports email/password or Google PKCE through hosted Supabase. Google does not require a BulkMailer password. Passwordless email login, user-entered codes and mandatory onboarding are absent. The provider SDK name `verifyOtp` remains only for consuming email-link hashes.
- Recovery uses an email link, a separate confirmation POST, signed request state and a proof bound to the verified user and session. Successful reset revokes refresh sessions globally and returns to login. Revocation failure retains the existing retry path.
- Current-device logout and a separate all-device confirmation use their respective supported provider scopes. Existing access tokens can remain valid until expiry.
- Native Next.js Server Action POSTs protect sensitive forms before hydration and without JavaScript. The former GET fallback at `e51b9f2` is corrected. Native submissions use clean 303 redirects; CAPTCHA, if enabled later, requires JavaScript.
- Identifiable delivery/configuration failures show safe retry feedback. Account-dependent results remain neutral to limit enumeration. Link landings use no-store/no-referrer and clean redirects; application request logging excludes credential-bearing callback paths. External ingress and email tracking remain release checks.
- Montserrat is bundled locally and shared across the app. Genty Sans remains restricted to the existing logo. Auth styles use the original landing palette, 38 px inputs, 44 px buttons and approved compact spacing. No unrelated page was redesigned.

The eight-character minimum is the owner's explicit choice. It permits weaker single-factor passwords than the longer minimum recommended in the security guidance linked from [Auth deployment](../AUTH_DEPLOYMENT.md). Longer unique passwords, provider abuse controls and supported compromised-password protection remain relevant; this report does not silently strengthen the owner's requirement.

## Final regression evidence

All commands used existing suites. Automated fixtures used synthetic configuration and disposable data, never the hosted project. Docker/Supabase/Mailpit were started only for the explicitly requested isolated Auth suite and cleaned up; normal application startup uses hosted Supabase with `npm run dev` on port 3000.

| Check | Actual result |
| --- | --- |
| Fresh npm installs, frontend/backend lint, typecheck and formatting | PASS |
| Frontend unit suite | PASS — 16 tests |
| Disposable PostgreSQL integration | PASS — 4 tests |
| Chromium production browser suite and production build | PASS — 21 tests, including Montserrat platform glyphs, keyboard focus, labels and responsive widths |
| Frontend/Express contract suite | PASS — 7 tests |
| Backend build and suite | PASS — 17 Windows tests |
| Compilation security, Turbopack and Webpack | PASS — 14 tests |
| Isolated Supabase Auth lifecycle | PASS — 8 tests including the parent lifecycle test; seven scenarios cover registration, expiry/resend/duplicates, scoped logout, cross-browser recovery/replay/refresh revocation, Google-only identity recovery, no-JavaScript forms and delayed-script keyboard POST |
| Dependency audits | PASS — zero reported vulnerabilities in either package |
| Secret scanning | PASS — Gitleaks 8.30.0, all 54 commits and tracked/unignored current source; existing specific history exceptions retained. The source scan's README random-key generator match was reviewed as a false positive and excluded only in temporary scan input. Private env files were excluded. |
| CI static validation | PASS — checksum-verified Actionlint 1.7.12, all four workflow files. Hosted CI execution remains UNVERIFIED. |
| Git whitespace validation | PASS |

The frontend install initially encountered a Windows lock from the running dev server; after stopping that listener, a fresh install and all checks passed. The server was restarted with the approved hosted configuration.

## Hosted owner-account verification

The owner explicitly approved one account and participated in credential entry and Google sign-in. Credentials and link URLs were not copied into repository evidence. No provider settings were changed during finalization.

| Workflow | Observed result |
| --- | --- |
| Registration and verification delivery | PASS — owner submitted signup; the matching new BulkMailer verification email arrived in the approved Gmail inbox. |
| Email confirmation | PASS — the email link reached clean `/auth/verify`; the confirmation button returned to login with the email-verified notice and no automatic login. |
| Password login | PASS — owner entered the password privately; the approved identity reached the dashboard. |
| Google | PASS — hosted Supabase initiated Google's BulkMailer account chooser; owner completed sign-in; the callback reached the dashboard without a password requirement. |
| Recovery | PASS — approved reset request delivered the recovery email; its link reached clean `/auth/recovery`, confirmation reached reset, owner submitted a new password, and the password-reset notice appeared. Subsequent password login reached the dashboard. |
| Current-device logout | PASS — the account menu action returned to login. |
| Logout all | PASS — separate scope confirmation appeared and submission returned to login. Independent hosted refresh-token rejection on a second device was not observed; the isolated suite verifies scope and revocation. |

## Landing-page difference

The retained before/after desktop captures both measure 1280 × 5363. Exactly 38 pixels differ, bounded by x=1216–1232 and y=42–47, entirely inside the “Log In” arrow. This is a raster difference, not a 38 px height/layout shift. The arrow's computed box is identical (x=1215, y=34.5, 19 × 19), as are font size 14 px, line height 24 px and transform `none`.

The Montserrat Latin font lacks U+2192, so Chromium renders that arrow with Arial. Next.js's Google-font fallback uses `size-adjust:112.83%` and the bundled-font fallback uses `110.19%`. A browser-only diagnostic restored the original fallback metrics: the arrow then matched the retained baseline with zero changed pixels, versus 38 with current metrics. This isolates the difference to fallback glyph scaling; landing layout, content and animations were preserved. No application styles were changed by the diagnostic. The retained mobile comparison is pixel-identical. A separate attempted baseline font mock failed to load the baseline webfont and is excluded from visual acceptance evidence.

Evidence: `frontend/.test-work/phase-3-finalization/arrow-baseline.png`, `arrow-current.png`, `arrow-original-fallback.png`, `landing-metrics.json`, and the enlarged `landing-header-before.png`, `landing-header-after.png`, `landing-header-difference.png`. Original comparison: `frontend/.test-work/phase-3-comparison/before-9956efb/landing-desktop.png`; approved corrected comparison: `frontend/.test-work/phase-3-final-auth/landing-desktop.png`.

## Screenshots and remaining release requirements

Approved auth screen captures: `frontend/.test-work/phase-3-final-auth/`. Final Forgot Password screenshots: `frontend/.test-work/phase-3-finalization/forgot-desktop.png` (1440 px) and `forgot-mobile.png` (390 px), visually inspected with the left brand card and no horizontal overflow. The production browser suite independently passes desktop/mobile layout and actual Montserrat glyph checks. Local screenshots are ignored review artifacts, not committed credentials or deployment assets.

Implementation and the above local/hosted development workflows are verified. Public release remains blocked by the [security register](../SECURITY_FINDINGS.md): Gmail OAuth state, template preview isolation, sender credential column access, historical exposure review, provider profile-completeness decisions, production origin/SMTP/tracking/ingress controls, abuse/CAPTCHA and compromised-password policy, and hosted CI. Full accessibility assessment, live Google-only new-account creation and independent hosted multi-device refresh-token revocation remain UNVERIFIED. Existing fixtures cover the Google-only identity shape and revocation. Phase 4 requires separate approval.

## Local checkpoint

The owner authorized a final local checkpoint after successful verification. The checkpoint contains the preserved Phase 3 working tree and final evidence documentation; obtain its identifier from `git log -1`. Screenshots, private configuration and temporary tools remain ignored. No push or deployment was performed.
