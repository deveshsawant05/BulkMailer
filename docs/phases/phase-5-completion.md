# Phase 5 implementation and acceptance

Phase 5 adds multiple send-only Gmail connections, private shared issuer/subject identity, short-lived single-use OAuth state with session and reconnect binding, PKCE S256, signed Google identity validation, local disconnect, same-mailbox reconnect, and explicit verification to the Google-verified address. The verification record distinguishes accepted, rejected and uncertain outcomes and stores separate message and envelope-address counts. The verification throttle is one attempt per mailbox and five per user per 24 hours. Provider acceptance establishes that Gmail accepted the verification message. Delivery, quota tier and send-as settings remain independently unverified.

The shared workspace includes compact navigation, a mobile drawer, Settings and signed-in identity. Campaign drafts can be saved without a sender. Profile editing, appearance, account lifecycle, delivery and full quota enforcement remain deferred.

## Hosted development

Migration `20261229000500` applied in a transaction with migration history and privilege checks. Seven existing Auth IDs were preserved at commit. Actual Supabase Auth, 27 PostgREST denials, verified TLS on both restricted pools, callback replay race, shared-mailbox isolation, verification reservation, campaign-reference preservation and pooled identity cleanup passed with two temporary accounts and synthetic Google responses. A final read after owner account deletion confirmed zero Auth accounts, zero synthetic mailboxes and the recorded migration.

## Release gates

SEC-001 is resolved for development. Live success exercised the state, PKCE and verified identity path. Single-use consumption, replay and session and reconnect binding retain their regression and hosted synthetic coverage. SEC-003 remains resolved for development. SEC-004 has no active fallback. SEC-009 passed the application regression checks and the available Express console sample contained no secret-bearing entries. Historical keys, grants and callback logs remain private owner review items. Production callback logging, ingress and tracing remain unverified.

The sender client shares a Google Cloud project with application sign-in and the legacy Mail access client. Before release, review existing grants, authorization isolation and provider revocation so sender grant cleanup cannot disrupt sign-in. Google can combine incremental grants across clients in a project, and revoking a combined authorization revokes its scopes together. BulkMailer keeps ordinary disconnection local. Complete the applicable Google sensitive-scope verification, production branding and HTTPS callback configuration. Account for refresh-token expiration in Google Testing mode and for uncertain Gmail capacity. Current approved quota baselines remain 500 personal Gmail and 2,000 eligible paid Workspace messages per rolling 24 hours, subject to lower provider restrictions. [Google OAuth web-server guidance](https://developers.google.com/identity/protocols/oauth2/web-server)

Desktop and mobile evidence from the synthetic signed-in browser suite is in the ignored `frontend/.test-work/phase-5/` directory. The completion checks below distinguish hosted Supabase and synthetic Google acceptance.

## Live acceptance status

The existing BulkMailer Google Cloud project has an External audience and is In production. The owner authorized proceeding within this project. The Gmail API is enabled. The new BulkMailer Gmail Senders web client has one authorized redirect URI, `http://127.0.0.1:3000/api/auth/gmail/callback`, and no browser origins. The legacy Mail access and Supabase clients were left intact. The local-only client uses the existing project audience. Publishing status and project-wide consent settings were preserved.

Express restarted with the verified database CA and returned HTTP 200. The signed-in Senders page loaded and Connect Gmail reached Google's account chooser. The owner completed consent and confirmed that connecting another Gmail account succeeded after an initial permission-set rejection.

Read-only hosted SQL verified migration `20261229000500`, two sender records linked to distinct mailboxes, and one active sender owned by an existing Auth user. The active sender was connected and had a private encrypted refresh credential, no stored access token, and the canonical grant `openid email https://www.googleapis.com/auth/gmail.send`. The live exchange persists this grant only after the provider scope response passes exact normalized comparison. This establishes the accepted scope set, including the absence of mailbox-reading permissions. Google's raw scope spelling was not retained. Catalog checks confirmed the ordinary application, authenticated and anonymous roles cannot select credential columns.

The rejected scope response was unavailable. The request asks only for the required scopes and omits the incremental authorization flag. The matcher ignores order and whitespace and accepts Google's `userinfo.email` alias. Missing or additional scopes are rejected. Prior grants, partial consent and any extra or missing scope on the initial response remain unconfirmed. The rejection is consistent with the intended security control. No defect was established, and the allowlist and existing reconnect guidance were retained.

Hosted records showed two accepted Gmail verification attempts for distinct mailboxes, each accounting for one message and one envelope address, with zero rejected or uncertain outcomes and no attempts within the same mailbox's 24-hour throttle window. The active connected sender has a matching accepted record by connection, owner and mailbox. The fixed destination is taken from the Google-verified connection row, and the sender action accepts no recipient override. This verifies Gmail API acceptance. Inbox delivery was not observed. No additional email was sent during final review.

The other sender is locally disconnected and has no credential row. Distinct live mailbox records and owner-reported reconnection are complemented by the existing duplicate, same-mailbox identity stability, wrong-mailbox rejection, refresh and reconnect-required, campaign-reference preservation, and sender-free drafting tests. No owner connections were changed during final review.

Phase 5 is complete for development. Public release remains gated by the requirements above.

## Regression results

PASS for both package lint, type checking, formatting and production builds. PASS for 17 frontend unit, seven disposable database, nine cross-service, 21 backend, 25 Chromium and 14 compilation-security tests. Both npm audits found zero vulnerabilities. The standalone disposable PostgreSQL probe was unavailable because the local Docker engine was stopped and PostgreSQL binaries were absent. Actual hosted PostgreSQL acceptance covered the restricted pools separately.

The final review ran read-only hosted queries and reviewed the available Express log sample. Application source was unchanged, so the 93-test regression and desktop and mobile evidence were reused.
