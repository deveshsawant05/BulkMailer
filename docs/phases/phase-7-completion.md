# Phase 7 development acceptance

Phase 7 is complete for development. Implementation checkpoint `45390ed` starts from the accepted Phase 6 checkpoint `7946d47`. Hosted Supabase records migration `20261229000700`.

## Recipient workflows

The Recipients page supports single and multiple contact entry, search, sorting, tag and list filters, editing and deletion. Users can create, rename and delete lists, tags and custom fields, and manage membership from the contact. A contact can belong to several lists. Field keys use letters, digits and underscores, start with a letter, and cannot use reserved system names.

CSV upload and tab-delimited paste open the same column-mapping review. An unambiguous email header is suggested. Users confirm the header row and email column and can rename the remaining columns before reviewing rows. Quoted cells, embedded delimiters, multiline text, blank lines, UTF-8 and BOM are supported. Postal codes and identifiers are kept as strings. Existing contact matches can be checked before import. Skip retains existing values and update applies the supplied fields, including mapped blanks. Either option can add a contact to the destination list. Import reports created, updated, skipped and excluded counts.

CSV exports include authorized email and custom values. Campaign export includes saved inclusion status and can produce a header-only template. Exports use a UTF-8 BOM, CRLF and quoted cells. Text that starts with a spreadsheet formula control character, including after leading whitespace or format characters, receives a leading apostrophe before CSV escaping. Leading tabs and newlines also receive an apostrophe. The protection changes those exported cells for plain-text round trips.

## Campaigns and personalization

A sender-free draft can start from direct addresses, selected contacts or a list. The campaign spreadsheet supports editable rows and cells, tab and Alt + arrow navigation, add and remove operations, row search and filtering, explicit exclusions, custom columns, autosave and manual save. Source selection resolves one copy per normalized primary address. Identical included rows can be deduplicated. Conflicting personalization rows require correction, removal or explicit exclusion before save. The draft can retain missing personalization values during preparation.

Selecting contacts or lists copies email and personalization values to the campaign. Later edits or deletion of contacts, field definitions and list memberships leave campaign rows intact. Campaign rows retain stable IDs and existing CC/BCC metadata during edits. The backend blocks workbook changes outside the draft state. Template replacement and refresh recalculate requirements and preserve saved values and mappings, including keys that are temporarily unused.

The preview searches and navigates saved recipients and uses the saved template and row snapshots. It lists missing required values and rejected subject or URL substitutions. Optional variables can render empty, and blank values can use a configured fallback. The server encodes URL segments, validates whole URLs, escapes text and rejects control characters in personalized subjects. The Phase 6 iframe and CSP restrict resources to the configured managed image origin by default.

## Hosted development verification

The migration committed through the authorized development project SQL editor. Preflight found migration `20261229000600`, one existing Auth account, zero campaigns and contacts, and zero duplicate included-address groups. Post-migration history recorded `20261229000700` with the existing account count preserved.

The application and Gmail writer connected through their separate restricted logins with verified PostgreSQL TLS. The Gmail writer lacked contact read privileges. Both logins lacked direct Gmail credential reads. PostgREST returned SQLSTATE 42501 for 27 reads across nine tables using anonymous access and two real authenticated accounts, and six authenticated write attempts. Express verified actual user tokens, concurrent import uniqueness, owned data visibility, cross-account list and snapshot denial, and a personalized snapshot that survived contact deletion. Cleanup removed both synthetic Auth accounts and their dependent fixtures.

## Regression evidence

| Check | Result |
| --- | --- |
| Backend unit and HTTP suite | PASS, 25 tests. |
| Frontend unit tests and disposable database integration | PASS, 17 and 7 tests. |
| Cross-service persistence and concurrency | PASS, 12 tests. Disposable PostgreSQL 17 covered real recipient races and the existing image reservation and cleanup races. |
| Chromium | PASS, 30 tests. Includes the two Phase 7 workflows, the preview containment regression and live Unlayer editing and reload. |
| Compilation security | PASS, 14 tests across Turbopack and Webpack. |
| Production builds, type checks and lint | PASS for both packages. The preserved owner capture config emits one lint warning. The public Playwright suite runs an isolated frontend production build. |
| Formatting | PASS for the backend and the Phase 7 frontend files. Full frontend format check reports the same eight owner files as Phase 6. |
| Dependency audits, actionlint, Gitleaks and Git whitespace | PASS. Both npm audits reported zero vulnerabilities. Gitleaks scanned history and the staged implementation with redaction. |

Signed-in Chromium screenshots are in the ignored `frontend/.test-work/phase-7/` directory as `contacts-desktop.png`, `contacts-mobile.png`, `campaign-desktop.png` and `campaign-mobile.png`. The views use 1440- and 390-pixel widths. On mobile, the spreadsheet scrolls within its table and the page stays within the viewport. The browser suite uses synthetic identities and a fixture API. The hosted probe covers the real Auth and PostgreSQL boundaries separately.

## Processing limits and later-phase decisions

The application bounds CSV and paste input at 512 KiB, up to 1,000 recipients per review, 64 input columns and 4,096 characters per cell. Custom data is bounded to 16 KiB per row. Campaign workbook saves have a 768 KiB payload boundary. Contact exports over 1,000 matching rows or the export size cap require narrower filters. These are development processing safeguards. The permanent campaign-recipient limit and per-message CC/BCC caps are open product decisions. Apply them during final campaign validation after measuring workloads.

The existing account suspension check remains active. No recipient-address suppression table existed in the accepted schema. Before launch approval, define how user-level suppression and applicable opt-outs affect selection and delivery. The simplest starting policy is to keep an explicit owner-level suppression record and make final validation independently block suppressed addresses. Provider-wide suppression, bounce and complaint ingestion, attachments, full CC/BCC composition, final review and delivery belong to later approved phases. The comprehensive authenticated redesign remains deferred.

The working tree preserves the five modified owner shell files and five untracked owner capture or workspace paths recorded in Phase 6. Phase 7 changes were committed separately. The application remains offline for public release.
