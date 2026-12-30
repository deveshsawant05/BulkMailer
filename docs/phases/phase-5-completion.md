# Phase 5 implementation and acceptance

Phase 5 adds multiple send-only Gmail connections, private shared issuer/subject identity, short-lived single-use OAuth state with session and reconnect binding, PKCE S256, signed Google identity validation, local disconnect, same-mailbox reconnect, and explicit verification to the Google-verified address. The verification record distinguishes accepted, rejected and uncertain outcomes and stores separate message and envelope-address counts. The verification throttle is one attempt per mailbox and five per user per 24 hours. Provider acceptance establishes that Gmail accepted the verification message. Delivery, quota tier and send-as settings remain independently unverified.

The shared workspace includes compact navigation, a mobile drawer, Settings and signed-in identity. Campaign drafts can be saved without a sender. Profile editing, appearance, account lifecycle, delivery and full quota enforcement remain deferred.

## Hosted development

Migration `20261229000500` applied in a transaction with migration history and privilege checks. Seven existing Auth IDs were preserved at commit. Actual Supabase Auth, 27 PostgREST denials, verified TLS on both restricted pools, callback replay race, shared-mailbox isolation, verification reservation, campaign-reference preservation and pooled identity cleanup passed with two temporary accounts and synthetic Google responses. A final read after owner account deletion confirmed zero Auth accounts, zero synthetic mailboxes and the recorded migration.

## Release gates

SEC-001 and SEC-009 application behavior passed local regression and synthetic-provider acceptance. SEC-003 isolation passed again on hosted development. SEC-004 has no active fallback. Historical keys, grants and old callback logs remain private owner review items. Production callback, ingress and tracing remain pending.

The existing Mail access Google client shares its project with the application sign-in clients. Live acceptance requires a dedicated sender OAuth project and credentials configured privately in Express, an owner-operated Google consent and explicit confirmation of the verification destination. No real verification email was sent. Current approved quota baselines remain 500 personal Gmail and 2,000 eligible paid Workspace messages per rolling 24 hours, subject to lower provider restrictions.

Desktop and mobile evidence from the synthetic signed-in browser suite is in the ignored `frontend/.test-work/phase-5/` directory. The completion checks below distinguish hosted Supabase and synthetic Google acceptance.

## Regression results

PASS for both package lint, type checking, formatting and production builds. PASS for 17 frontend unit, seven disposable database, nine cross-service, 21 backend, 25 Chromium and 14 compilation-security tests. Both npm audits found zero vulnerabilities. The standalone disposable PostgreSQL probe was unavailable because the local Docker engine was stopped and PostgreSQL binaries were absent. Actual hosted PostgreSQL acceptance covered the restricted pools separately.
