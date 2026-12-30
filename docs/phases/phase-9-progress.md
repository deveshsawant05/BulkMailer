# Phase 9 campaign management progress

The initial Phase 9 checkpoint implemented name-only drafts, the personal-template creation entry point and campaign duplication.

- A campaign starts with a name. Sender and template are optional at creation. The signed-in form submits through a Next.js Server Action over POST, and Express owns the write.
- Selecting **Start campaign** on a personal template preselects that owned template in the form. Express creates the independent content and variable snapshot when the draft is saved. Contact and list entry points still resolve owned sources through Express.
- **Duplicate** opens a new draft with an independent copy of the saved content, variable definitions, recipient values, stored CC and BCC addresses, sender reference and inline email image references. The copy retains filename requests. Its campaign files and confirmed assignments must be replaced.
- Duplication locks the owned source campaign and runs inside the existing application transaction. Fresh campaign and recipient IDs prevent assignment reuse across campaigns. The checkpoint uses the existing schema and restricted runtime privileges.

## Verification

| Area | Result |
| --- | --- |
| Backend | PASS. Production build, lint, formatting and 30 tests. |
| Frontend | PASS. Type check, production build, 17 unit tests and seven migrated database tests. Lint completed with one existing warning in the owner's capture config. Changed files passed formatting. Repository-wide frontend formatting fails on eight pre-existing owner files. |
| Cross-service | PASS. Twelve tests ran in the standard suite. The two opt-in probes passed separately in disposable PostgreSQL 17 clusters, covering recipient import serialization, stale revisions, attachment quota, image reservations and interrupted uploads. |
| Chromium | PASS. 34 tests passed and live Unlayer was skipped. Coverage includes sender-free creation, name-only creation at 1,440 and 390 px, native POST with JavaScript disabled, template prefilling, duplicate navigation, workbook autosave and private attachment interactions. |
| Security | PASS. Fourteen compilation-security tests, staged diff secret scan, workflow validation and both npm audits. Disposable database fixtures verified cross-account duplication denial and file separation. |
| Hosted and capacity | UNVERIFIED. This checkpoint required no migration and did not run hosted verification or the 5,000-row performance acceptance. |

The signed-in creation captures are `frontend/.test-work/phase-9/create-1440.png` and `frontend/.test-work/phase-9/create-390.png`. Compared with the owner references, this checkpoint retains the existing panel layout while reducing spacing, adding the mobile navigation trigger and removing the input overlays that clipped field text. The name-only form still scrolls on mobile.

## Remaining acceptance

Phase 9 still requires the resumable multi-step wizard, draft-wide autosave, explicit save and exit, complete campaign list and draft management, CC and BCC composition, sender settings during draft editing, suppression, centralized validation, recipient review, warning acknowledgement and dashboard checklist. The existing recipient workbook and its autosave remain the starting point. The proposed 5,000-row workload and hosted Phase 9 security acceptance remain unverified.

Delivery, scheduling execution and test sends are outside Phase 9. Future delivery must recheck sender and suppression eligibility, validate actual MIME size, keep BCC out of outgoing headers, and use an approved verified destination for test sends.

## Integrated preparation checkpoint

The draft detail view now provides Details, Recipients, Attachments, Sender, Preview and Review steps. Settings autosave with a separate revision from workbook changes. The step is stored on the campaign. Save and exit flushes recipient and settings edits. Drafts can be resumed, renamed, duplicated or deleted through the existing owner-scoped campaign workflows. Campaign management adds search, sorting and status filtering.

The spreadsheet accepts semicolon-delimited CC and BCC cells through editing, CSV or paste. The blank CSV includes email, CC, BCC, template-driven fields and attachment filenames. The development ceilings are five CC and five BCC addresses per message, 5,000 campaign rows, 512 KiB import text and 960 KiB per workbook save. Separate rows can share an address and address repetitions within one message require correction. The primary To row supplies all personalization. CC and BCC receive the same personalized content and files. Review retains separate row, message, To, CC, BCC and envelope counts.

Owner suppressions store a normalized address and reason. Their presence blocks the affected included row in review and cannot be bypassed by acknowledging warnings. Reviewed drafts have no permanent ready flag. Final confirmation revalidates current saved data, compares the reviewed evidence and verifies warning acknowledgement. The existing sandboxed iframe renders one saved recipient's message at a time. The dashboard checklist reports real account activity and stores dismissal in preferences.

The forward migrations are `20261229000900`, `20261229000901` and `20261229000902`. The authorized Supabase SQL Editor applied all three migrations atomically and reloaded PostgREST. The preflight and post-migration counts were one Auth account and zero campaigns, recipient rows and attachments. Hosted catalog checks passed for suppression RLS, BCC update grants and both application roles’ denial of direct Gmail credential reads. Anonymous hosted PostgREST returned HTTP 401 / SQLSTATE 42501 for campaigns, recipients, attachments, suppressions and preferences. The rollback-only runtime check stopped because the SQL Editor role could not assume `bulkmailer_app`. Counts after the attempt confirmed no fixtures remained. Both configured runtime logins failed verified TLS with `SELF_SIGNED_CERT_IN_CHAIN`. Hosted runtime owner isolation, authenticated PostgREST and concurrent writes remain open.

Phase 10 must independently check current sender authorization and suppression, omit BCC from outgoing headers, enforce final MIME size and implement provider-wide suppression before delivery. Public release remains outside this checkpoint.

### Integrated verification

| Area | Outcome |
| --- | --- |
| Builds and static checks | PASS for both production builds, backend lint and format, frontend type checking and lint. Frontend lint retained the owner's capture configuration warning. |
| Regression | PASS for 30 backend, 17 frontend unit, seven frontend database and 14 compilation-security tests. Disposable PostgreSQL cross-service suite passed 15 with one opt-in probe skipped. Final targeted recipient suite passed five with the separate PostgreSQL concurrency probe skipped there and passed in the earlier disposable run. |
| Browser | PASS for 37 repository public and signed-in workspace Chromium tests with live Unlayer skipped. The untracked owner capture test timed out when included in unrestricted discovery. |
| 5,000-row workload | PASS for the representative synthetic workbook. Disposable API measured 51 ms CSV parse, 357 ms first save, 368 ms repeat save with row IDs and 382 ms validation. Signed-in Chromium with fixture HTTP measured 2.00 s import-to-grid, 1.70 s edit interaction, 3.16 s autosave including debounce and 0.33 s for two preview selections. The spreadsheet renders 20 rows at a time. The byte caps can limit workbooks with wider rows. |
| Layout | Inspected signed-in review at 1440 and 390 px against the owner references. The mobile step navigation wraps to two rows and the review uses a single column. The spreadsheet scrolls within its own container. Review and workbook captures live in `frontend/.test-work/phase-9/`. |
| Security | PASS for disposable PostgREST anonymous and authenticated role denial, migrated ownership checks, sender and suppression checks, stale evidence and preview isolation. Both npm audits reported zero vulnerabilities. Hosted acceptance remains partial as described above. |

## Hosted development acceptance

| Check | Result |
| --- | --- |
| Migration ledger | PASS. The hosted SQL Editor listed `20261229000900 campaign_copy_addresses`, `20261229000901 recipient_suppressions` and `20261229000902 campaign_preparation`. No migrations were reapplied. |
| Verified transport | PASS. With the startup variable unset, both configured direct connections reproduced `SELF_SIGNED_CERT_IN_CHAIN`. Exporting `NODE_EXTRA_CA_CERTS` to the existing Supabase project CA before launching Node restored chain and hostname verification and TLS 1.3 on both restricted application pools. The session pooler remains the documented IPv4 option. |
| Hosted ownership | PASS. Loopback Express used real hosted Auth sessions and the restricted application pool. The owner could read their draft. A second account was denied campaign and workbook access. A real foreign sender ID and foreign contact and list IDs were rejected. A second campaign's file could not be mapped into the first. Suppression read and removal were owner-scoped. Duplicate campaign content and recipient values survived source edits, with distinct recipient IDs. Attachment bytes used a disposable in-memory adapter while metadata and mappings used hosted PostgreSQL. |
| Draft writes and identity | PASS. Two simultaneous writes using the same revision produced HTTP 200 and 409 in each of the workbook and settings races. Stale retries returned 409. The same PostgreSQL backend cleared transaction-local identity and lost access to the fixture campaign after both commit and rollback. |
| Permission separation | PASS. The runtime role checks accepted both restricted logins. Direct credential reads were denied. The application login could read campaign metadata and was denied the writer disconnect routine. The writer performed a synthetic disconnect and was denied direct campaign access. |
| PostgREST | PASS. Seven anonymous requests returned HTTP 401 and fourteen authenticated requests across two accounts returned HTTP 403, all with SQLSTATE 42501. Objects were campaigns, campaign recipients, attachments, recipient attachment mappings, suppressions, user preferences and Gmail connections. |
| Workbook boundary | PASS. Hosted Express rejected 983,041 bytes with HTTP 413 / PAYLOAD_TOO_LARGE and preserved the previous workbook and revision. A corrected 983,040-byte request saved all rows and values. The focused signed-in Chromium test confirmed the 960 KiB error, retained the unsaved edit, withheld the saved state and sent a successful save after correction. The browser used the standard synthetic HTTP fixture. |
| Review integrity | PASS. Hosted confirmation accepted current evidence and kept the campaign in DRAFT. Saved draft revisions, template replacement and sender disconnection invalidated earlier evidence. Disposable route checks covered attachment addition, removal and replacement, newly added suppression, warning acknowledgement and final confirmation. |
| Fixture cleanup | PASS. Cleanup removed task-created Auth accounts and their application records. Attachment metadata was removed before deleting fixture accounts because the campaign deletion guard protects campaigns with active files. The dashboard query confirmed zero accounts for the final fixture pair and zero campaigns for the earlier cleanup target. |

The 5,000-row development safeguard is subject to the 960 KiB UTF-8 JSON save cap and per-cell, row-value and column limits. The API bounds recipient cells at 4,096 characters and serialized values at 16 KiB per row. The 512 KiB import-text cap applies independently. The saved state advances only after a successful save.

The attachment regression exposed a draft review blocker. The removed common file's cleanup record still counted as an unavailable active attachment, even after replacement. Draft review and recipient preview now exclude removed common files from the active set. Duplication no longer counts expired common files from a draft as required replacements. Cleanup metadata and checks for stale personalized mappings remain in place. The correction was verified locally against the migrated database fixture and does not require a migration or grant change.

The accepted baseline at `b38ce3d` includes 37 passing Chromium tests, the skipped live Unlayer case, the existing capture lint warning and the existing frontend formatting failures. The owner capture timeout was outside the official run. The 5,000-row benchmark was reused.

Closure regression passed the Express production build, lint and 30 backend tests, the cross-service suite with 14 passing and two opt-in PostgreSQL probes skipped, the focused attachment review and duplication test, 14 compilation-security tests, changed-file formatting and a staged secret scan. Three targeted Chromium tests passed for attachment workflow, wizard review and payload recovery. The initial attachment browser run timed out at a step change on cold startup. The test now verifies that the step opened before proceeding. The earlier disposable PostgreSQL probe and the new hosted draft races supply the real PostgreSQL evidence.

Phase 9 development acceptance is complete. Review creates no delivery authorization. Phase 10 must independently revalidate the current campaign, sender authorization, recipients, owner and provider suppression, attachment availability and final MIME size before accepting delivery, and omit BCC from delivered headers. Production release still requires the outstanding security register items, Google OAuth verification and production callback configuration, attachment malware detection and provider validation, and production ingress and logging checks. See the [security register](../SECURITY_FINDINGS.md).
