# BulkMailer agent instructions

- Start with [HANDOFF.md](docs/HANDOFF.md) and [PROJECT_STATUS.md](docs/PROJECT_STATUS.md). Load additional documents only when relevant. Record new decisions and verification evidence in repository documentation and update the handoff before completing major tasks.
- Read [README.md](README.md), [conventions](docs/CONVENTIONS.md), and affected source before editing. Work only in the approved phase. Preserve user changes and avoid speculative service scaffolding.
- The owner decides product behavior and material architecture changes. Keep changes small and explain trade-offs when they affect the product or its trust boundaries.
- Use npm, preserve the lockfile, and use strict TypeScript for new application modules. Migrate JavaScript incrementally. Keep formatting automated and add dependencies only for a demonstrated need.
- Check the [security register](docs/SECURITY_FINDINGS.md) before changing auth, integrations, or data access. Validate external inputs at runtime, verify ownership on trusted boundaries, and keep RLS and credentials least-privileged.
- Keep credentials and tokens out of output, logs, fixtures, and Git. Use synthetic inputs and disposable databases. Never send real email during verification or run destructive operations against an existing database.
- Work on local `main` unless instructed otherwise. Commit only when authorized. Do not rewrite history, discard changes, push, deploy, or use hosted Supabase, Vercel, AWS, Google Cloud, or other connected infrastructure without explicit approval.
- Run relevant [checks](docs/TESTING.md) and report actual PASS, FAIL, BLOCKED, or UNVERIFIED outcomes. Update affected documentation and stop at the authorized phase boundary.
