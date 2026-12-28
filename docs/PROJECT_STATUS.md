# Project status

BulkMailer is a pre-release app for preparing personalized email campaigns. The application remains offline and delivery is paused.

| Area | Status |
| --- | --- |
| Repository and tooling | One Next.js application in `frontend/`, strict TypeScript, npm, and Prettier. |
| Templates and campaign drafts | Implemented. Action tests use stubs, and the PostgreSQL tests exercise draft persistence, rollback, and RLS. |
| Sign-in and Gmail connection | Implemented with open [security findings](SECURITY_FINDINGS.md). Signed-out route checks are local. Hosted authenticated behavior remains unverified. |
| Analytics and delivery | Basic dashboard statistics exist. Delivery, scheduling, and full analytics remain pending. |
| Engineering foundation | Phase 1 local implementation complete. Hosted CI verification is pending. |
| Backend and workers | Planned in the [roadmap](ROADMAP.md). Phase 2 requires owner approval. |

The owner must verify the real Supabase key class, configure the local environment privately, and arrange authorized hosted verification. Before approving any push, review Vercel's production-branch linkage and automatic deployment settings. A future approved deployment will use `frontend/` as its root and keep the authorized callback URLs. The release blockers in the security register take priority over public deployment.

## Phase 1 verification

- Local quality gates use `npm ci`, `npm run lint`, `npm run typecheck`, and `npm run format:check`. The automated suite contains four unit tests, four disposable PostgreSQL tests, 19 Chromium tests, and 12 compilation security tests. Browser checks include six public routes, ten protected redirects, and five static assets. The browser suite runs a production build with synthetic public configuration.
- The suite passed on Windows and in a disposable Debian Bookworm container using Node.js 24.15.0 and npm 11.12.1. The Linux run confirms local cross-platform behavior. GitHub-hosted Ubuntu execution remains unverified.
- The PostgreSQL 17 Docker probe also applied the unchanged schema and verified signed-in draft creation, rollback on duplicate recipients, and cross-account denial. No hosted database was used.
- Fresh `npm audit --audit-level=high` reported zero vulnerabilities. `actionlint` passed for both workflows, and the redacted Gitleaks history scan found no unapproved matches after the two [specific exceptions](../.gitleaksignore).
- The type checker uses strict settings for TypeScript. The codebase still includes 67 JS/JSX application modules outside global JavaScript checking. The [technical debt register](TECHNICAL_DEBT.md) tracks incremental follow-up.

Recovery starts at `c0d0cb3` and the later local checkpoints. Review intervening commits and use targeted reverts or selective path restoration after preserving later work. No remote push, deployment, credential changes, or hosted testing occurred during this phase.
