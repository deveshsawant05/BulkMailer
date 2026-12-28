# Continuous integration

Phase 1 implements verification only. Public deployment remains gated by the [security register](SECURITY_FINDINGS.md). Hosted workflow execution requires an authorized push or manual dispatch and remains unverified.

[`frontend-ci.yml`](../.github/workflows/frontend-ci.yml) runs on `main` pushes affecting frontend, Supabase, root quality configuration, or the workflow itself. Documentation-only edits do not schedule a frontend build. The workflow supports manual dispatch. It uses Ubuntu 24.04, Node.js 24.15.0, and npm with the frontend lockfile and npm download cache. The browser step runs `npm run build` in a disposable Next.js copy. The security suite builds separately to exercise both engines and negative cases. The default tests include in-memory PostgreSQL with RLS roles. The workflow uses synthetic settings and no production credentials.

Dependency auditing reports all advisory severities and fails at high or critical. Registry errors fail the audit step. [`secret-scan.yml`](../.github/workflows/secret-scan.yml) runs on every `main` push and manual dispatch, scans checked-out Git history with checksum-verified Gitleaks 8.30.1, and prints redacted output without uploading reports. To reproduce it locally, run `gitleaks git --redact=100 --no-banner --log-opts='--all' .` from the root. The [fingerprints](../.gitleaksignore) identify one verified documentation false positive and the reviewed removed worker fallback. The exception for that historical occurrence does not close SEC-004. Review future findings privately.

Both workflows use `contents: read`, official actions pinned to release commit SHAs, and checkout without persisted credentials. They have no deployment steps, write permissions, or cloud identities. Keep deployment workflows separate when later approved.

For maintenance, use the official [workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax), [secure use guidance](https://docs.github.com/en/actions/reference/security/secure-use), and [Node.js setup guide](https://docs.github.com/en/actions/tutorials/build-and-test-code/nodejs).
