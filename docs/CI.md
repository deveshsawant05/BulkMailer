# Continuous integration

These workflows verify source and dependencies. Public deployment remains gated by the [security register](SECURITY_FINDINGS.md). Actual hosted runs for the Phase 12 push are recorded in the [verification report](phases/phase-12-progress.md).

[`frontend-ci.yml`](../.github/workflows/frontend-ci.yml) runs on `main` pushes affecting frontend, Supabase, root quality configuration, or the workflow itself. Documentation-only edits do not schedule a frontend build. The workflow supports manual dispatch. It uses Ubuntu 24.04, Node.js 24.15.0, and npm with the frontend lockfile and npm download cache. The browser step runs `npm run build` in a disposable Next.js copy. The security suite builds separately to exercise both engines and negative cases. The default tests include in-memory PostgreSQL with RLS roles. The workflow uses synthetic settings and no production credentials.

[`backend-ci.yml`](../.github/workflows/backend-ci.yml) runs on `main` pushes affecting the backend, relevant root configuration, or frontend inputs to the contract suite. It supports manual dispatch. It uses the same runner and Node version, installs the backend lockfile independently, checks lint, types and formatting, compiles for production through `npm test`, runs the tests, and performs a fresh backend audit. It installs the frontend separately to run `test:backend` with the compiled Express app and synthetic fixtures. This job does not build Next.js or launch Chromium. Client-only import checks run under the frontend security suite.

[`worker-ci.yml`](../.github/workflows/worker-ci.yml) runs on worker and shared root quality changes and supports manual dispatch. It uses the independent worker lockfile, checks lint, types and formatting, compiles for production through `npm test`, runs worker tests and audits dependencies. The EC2-backed integration remains opt-in.

Dependency auditing reports all advisory severities and fails at high or critical. Registry errors fail the audit step. [`secret-scan.yml`](../.github/workflows/secret-scan.yml) runs on every `main` push and manual dispatch, scans checked-out Git history with checksum-verified Gitleaks 8.30.1, and prints redacted output without uploading reports. To reproduce it locally, run `gitleaks git --redact=100 --no-banner --log-opts='--all' .` from the root. The [fingerprints](../.gitleaksignore) identify one verified documentation false positive and the reviewed removed worker fallback. The exception for that historical occurrence does not close SEC-004. Review future findings privately.

Frontend CI covers Auth input validation, public and protected routes, and native form submission with JavaScript disabled. CI uses offline fixtures and does not require project credentials. Hosted provider verification is separately authorized.

All four workflows use `contents: read`, official actions pinned to release commit SHAs, and checkout without persisted credentials. They have no deployment steps, write permissions, or cloud identities. Keep deployment workflows separate when later approved.

For maintenance, use the official [workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax), [secure use guidance](https://docs.github.com/en/actions/reference/security/secure-use), and [Node.js setup guide](https://docs.github.com/en/actions/tutorials/build-and-test-code/nodejs).

## Phase 12 checks

Deployment configuration has an independent workflow validating Actions syntax, shell syntax and the Compose model and building both Linux images locally on the runner. The manual ECR publishing workflow uses a guarded GitHub environment and AWS OIDC, and records the immutable image digests. Existing application checks run independently. [Activation requirements](DEPLOYMENT.md#registry-deployment-identities-and-rollout)

The Ubuntu runner creates an empty required backend env fixture before validating the production Compose file. GitHub defaults to a read-only repository and packages token with PR creation and approval disabled. The registry environment accepts only `main` and requires the repository owner's review. Self-review is available for the sole owner. Administrator bypass was disabled. Both registry variables are set at environment scope. Only the manual publishing job requests an OIDC token.

The owner-approved [Debian publisher run](https://github.com/deveshsawant05/BulkMailer/actions/runs/53151713281) and [Alpine publisher run](https://github.com/deveshsawant05/BulkMailer/actions/runs/53158451318) succeeded. EC2 runs the Alpine images from `358d0d0` by digest. The deployment retains protected Vercel access and synthetic delivery. Maintenance rollback passed. A compatible application downgrade remains unverified because there is no earlier accepted runtime digest. [Hosted deployment evidence](phases/phase-12-progress.md#hosted-aws-and-protected-frontend-acceptance)
