# Phase 4 completion

Phase 4 began from clean local `main` at `d7002e1`. The owner authorized replacement of obsolete BulkMailer application data and objects in Supabase project `gpivkbjnwsvjxeemmqnd` and waived a separate application backup and restore rehearsal. The project remains offline for public use.

## Hosted cutover

- **PASS**. PostgreSQL 17.12 preflight confirmed seven empty legacy application tables, seven Auth accounts, no migration history and no dependencies outside the scoped replacement. The three approved migrations and their history committed with the scoped removal. The seven original Auth IDs matched inside the replacement transaction. Auth accounts, provider identities, Google login configuration, Storage and provider-managed schemas were preserved.
- **PASS**. Version `20261229000400_hosted_draft_identity` resolved a hosted permission difference found in initial acceptance. The project administrator lacks grant authority on the provider-owned `auth` schema. The corrected draft routine uses Express's verified transaction-local identity, remains an invoker, and retains the intended grants. It committed with its history row. The other versions are `20261229000100_legacy_baseline`, `20261229000200_data_foundations` and `20261229000300_persistence_permissions`.
- **PASS**. The hosted catalog contains 20 public application tables and two private tables, 22 primary keys, 27 validated foreign keys, six policies, and three application routines. All application tables have RLS. The legacy delivery tables and `job_status` are absent. The inventory and relationships are in the [database guide](../DATABASE.md). Live constraints rejected cross-owner template references and cross-campaign attachment mappings.
- **PASS**. Both restricted logins connected through the verified TLS direct endpoint and served requests through separate pools. The normal application login has no private schema usage, table ownership, BYPASSRLS or permanent schema creation rights. The writer can execute its dedicated routine and cannot read application or private credential tables. Provider-level default grants remain in place. The application objects have explicit revocations.

## Hosted acceptance

| Gate | Evidence |
| --- | --- |
| PostgREST | **PASS**. 84 denials across anonymous and two authenticated synthetic identities. Own-row and cross-account reads, writes, the draft RPC, private schema and the credential routine were denied. Results were 25 HTTP 401 and 50 HTTP 403 with `42501`, six HTTP 406 with `PGRST106`, and three HTTP 404 with `PGRST202`. |
| Express and pooling | **PASS**. Verified owners could create, read, update and delete templates and drafts. Recipient updates, sender metadata and dashboard queries passed. A pooled connection alternated verified owners and cleared identity after transactions. A forced transaction error rolled back the write. Cross-owner operations were isolated and uncontrolled inputs returned safe responses. |
| Gmail credential write | **PASS**. The existing Next callback and BFF transport used a controlled Google response with a real Supabase session and the live Express writer. Missing or invalid service and bearer credentials were denied. An injected owner was rejected. A successful write returned empty HTTP 204 and stored ciphertext linked to the verified owner. A rejected credential write rolled back the metadata change. The application and writer roles could not read private credentials. Synthetic tokens, ciphertext and the bridge key were absent from the Express application log. |
| Authenticated browser | **PASS**. Desktop and mobile sign-in and workspace reads passed against hosted data. Browser tests created and reopened a draft using a stored template, synthetic sender and recipient. They created, reopened and edited a template in Unlayer and deleted a template through the Next server action. The existing workspace layout and pre-existing design observations are documented in the [UI/UX standard](../UI_UX.md#baseline-observations). Desktop and mobile captures are under `frontend/.test-work/phase-4-hosted/`. |
| Legacy retirement | **PASS**. The frontend now uses Express for all business persistence. The legacy query branches and mode setting were removed. With Express unreachable, the Next business action returned a controlled error. Supabase Auth remains the identity provider. |
| Fixture cleanup | **PASS**. Only synthetic accounts created for the run were deleted. The final database has seven Auth accounts and seven backfilled profiles, with zero rows in templates, campaigns, recipients, sender metadata, attachments, attachment mappings and private Gmail credentials. |

## Regression and release scope

- **PASS**. 16 frontend unit, 7 PGlite database and migration, 20 backend, 8 cross-service, 23 Chromium, 14 compilation-security and 1 real PostgreSQL 17.12 integration test. The real PostgreSQL probe includes the hosted restriction on explicit access to the `auth` schema.
- **PASS**. Frontend and backend lint, type checks, formatting and production builds. Both npm audits reported zero vulnerabilities. Actionlint, redacted Gitleaks history and staged checks, and Git whitespace checks passed.
- **Closed**. SEC-003 for the development cutover. SEC-001, SEC-002 and SEC-009 remain open alongside the other release items in the [security register](../SECURITY_FINDINGS.md).
- Real Gmail grants and campaign delivery were outside the acceptance run. The seven original Auth accounts were preserved. Earlier Google login and email lifecycle evidence is in the [Phase 3 report](phase-3-completion.md).

Phase 4 is complete. The remaining schema foundations precede their user-facing workflows. The local development configuration uses the migrated project, and public release and Phase 5 require separate approval.
