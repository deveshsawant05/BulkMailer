# BulkMailer agent instructions

- Start with [HANDOFF.md](docs/HANDOFF.md) and [PROJECT_STATUS.md](docs/PROJECT_STATUS.md). Load additional documents only when relevant. Record new decisions and verification evidence in repository documentation and update the handoff before completing major tasks.
- Read [README.md](README.md), [conventions](docs/CONVENTIONS.md), and affected source before editing. Work only in the approved phase. Preserve user changes and avoid speculative service scaffolding.
- The owner decides product behavior and material architecture changes. Keep changes small and explain trade-offs when they affect the product or its trust boundaries.
- Use npm, preserve the lockfile, and use strict TypeScript for new application modules. Migrate JavaScript incrementally. Keep formatting automated and add dependencies only for a demonstrated need.
- Check the [security register](docs/SECURITY_FINDINGS.md) before changing auth, integrations, or data access. Validate external inputs at runtime, verify ownership on trusted boundaries, and keep RLS and credentials least-privileged.
- Keep credentials and tokens out of output, logs, fixtures, and Git. Use synthetic inputs and disposable databases. Never send real email during verification or run destructive operations against an existing database.
- Work on local `main` unless instructed otherwise. Commit only when authorized. Do not rewrite history, discard changes, push, deploy, or use hosted Supabase, Vercel, AWS, Google Cloud, or other connected infrastructure without explicit approval.
- Run relevant [checks](docs/TESTING.md) and report actual PASS, FAIL, BLOCKED, or UNVERIFIED outcomes. Update affected documentation and stop at the authorized phase boundary.
- Treat simplicity and maintainability as requirements. Prefer existing framework capabilities and supported provider APIs. Add abstractions only for a demonstrated need.
- Before implementing or modifying user-facing functionality, read and follow the authoritative [UI/UX design standard](docs/UI_UX.md) and inspect the relevant shared components. Preserve BulkMailer's palette, Montserrat interface, Genty Sans logo, original landing page and approved authentication. Reuse shared components for compact, responsive, accessible authenticated layouts, without breadcrumbs. Treat references as visual guidance within approved scope. Verify affected UI at desktop and mobile sizes and report deviations with screenshots or equivalent evidence. Get explicit owner approval for global font, palette or brand changes.
- Keep feature-specific UI work within the approved scope. Preserve unrelated features, workflows and visual behavior.
- Render sensitive forms with a native POST path that stays safe before hydration and when JavaScript is unavailable. Validate input and authorization on the server.

## Execution efficiency and owner approvals

BulkMailer is a solo-developed pre-release SaaS. Keep development and verification proportionate to the project's scale.

Once a phase's implementation scope is approved, execute all authorized implementation, configuration, testing, remediation and documentation work without requesting repetitive intermediate approvals.

Batch related operations and minimize unnecessary tool calls, repeated investigations, redundant test executions and documentation checkpoints.

Continue independent work when an environmental blocker prevents one operation.

Request owner intervention only for genuine unresolved product decisions, unavailable access, actions outside the approved scope, material architecture changes or risks to resources that must be preserved.

Do not confuse excessive procedural caution with security. Maintain meaningful security and acceptance checks while avoiding unnecessary ceremony.

Return one consolidated completion report per phase where practical.

Never treat execution efficiency as permission to skip security verification, conceal failures or exceed the owner's authorization.
