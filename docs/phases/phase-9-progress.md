# Phase 9 campaign management progress

Phase 9 development acceptance remains open. This checkpoint implements name-only drafts, the personal-template creation entry point and campaign duplication.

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

Phase 9 remains open pending hosted runtime acceptance. The local browser acceptance and hosted SQL/catalog acceptance were run separately.
