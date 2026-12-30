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
