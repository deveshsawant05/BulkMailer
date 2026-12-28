# Project status

BulkMailer is a pre-release app for preparing personalized email campaigns. The application remains offline and delivery is paused.

| Area | Status |
| --- | --- |
| Repository and tooling | One Next.js application in `frontend/`, strict TypeScript, npm, and Prettier. |
| Templates and campaign drafts | Implemented. Action tests use stubs, and the PostgreSQL tests exercise draft persistence, rollback, and RLS. |
| Sign-in and Gmail connection | Implemented with open [security findings](SECURITY_FINDINGS.md). Signed-out route checks are local. Hosted authenticated behavior remains unverified. |
| Analytics and delivery | Basic dashboard statistics exist. Delivery, scheduling, and full analytics remain pending. |
| Engineering foundation | See [testing](TESTING.md), [CI](CI.md), and the final Phase 1 verification below. |
| Backend and workers | Planned in the [roadmap](ROADMAP.md). Phase 2 requires owner approval. |

The owner must verify the real Supabase key class, configure the local environment privately, and arrange authorized hosted verification. The release blockers in the security register take priority over public deployment.
