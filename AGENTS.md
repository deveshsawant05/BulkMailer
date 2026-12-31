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
- Render sensitive forms with a native POST path that stays safe before hydration and when JavaScript is unavailable. Validate input and authorization on the server.

## Mandatory visual design and quality standard

Apply this standard in every phase. If existing UI guidance differs, follow this section.

- Before implementing or modifying user-facing functionality, read and follow [docs/UI_UX.md](docs/UI_UX.md) and inspect the relevant shared components. Before implementing or modifying authenticated UI, also visually inspect all seven original owner-provided images in [docs/design/references/](docs/design/references/) and review the relevant rendered application screens. The seven images are BulkMailer's primary visual references for layout, proportions, spacing, hierarchy and information density.
- Keep BulkMailer compact, colourful, refined, professional and information-dense throughout the application. Use theme-based accents, tinted surfaces, meaningful status colours and consistent component proportions. Avoid bland grayscale layouts, excessive whitespace, oversized components and unrelated palettes.
- Preserve the existing colour theme, Montserrat interface typography and Genty Sans logo. Global font, palette or branding changes require explicit owner approval. Preserve the original landing page and approved authentication screens unless the owner explicitly authorizes changes.
- Redesign authenticated pages and shared layout components as needed for visual consistency within the approved feature scope. Correct poor layouts and inconsistent components while preserving unrelated features, workflows and visual behaviour.
- The comprehensive authenticated redesign is deferred until major product functionality is implemented. Phase 6 UI work is limited to templates, editors and their campaign integration. Use the seven references to guide compact, accessible interfaces within that scope.
- Never introduce breadcrumbs or reserve a dedicated top bar solely for sidebar controls. Integrate collapse and expand controls into the sidebar. Keep the collapsed desktop icon rail accessible and provide an accessible, responsive mobile drawer with its trigger in the page header.
- Verify affected UI at desktop and mobile sizes and document any deviations with visual evidence. For substantial UI changes, inspect and capture screenshots of the actual rendered application at both sizes, compare them with the primary references and correct meaningful visual inconsistencies before reporting completion. Passing functional tests alone does not establish visual design acceptance.

## Execution efficiency and owner approvals

BulkMailer is a solo-developed pre-release SaaS. Keep development and verification proportionate to the project's scale.

Once a phase's implementation scope is approved, execute all authorized implementation, configuration, testing, remediation and documentation work without requesting repetitive intermediate approvals.

Batch related operations and minimize unnecessary tool calls, repeated investigations, redundant test executions and documentation checkpoints.

Continue independent work when an environmental blocker prevents one operation.

Request owner intervention only for genuine unresolved product decisions, unavailable access, actions outside the approved scope, material architecture changes or risks to resources that must be preserved.

Do not confuse excessive procedural caution with security. Maintain meaningful security and acceptance checks while avoiding unnecessary ceremony.

Return one consolidated completion report per phase where practical.

Never treat execution efficiency as permission to skip security verification, conceal failures or exceed the owner's authorization.

## Permanent application boundaries

Keep three independent root-level npm applications. `frontend/` runs Next.js, `backend/` runs Express and owns business operations, and `worker/` runs the BullMQ consumer. Each owns its lockfile, runtime configuration, build, and entry point. Keep the worker outside Express and connect it through the authenticated internal HTTP API.

## Phase 10 delivery

Redis runs exclusively on the authorized EC2 host, including development. Use a loopback SSM tunnel for local Express and the separate BullMQ worker. PostgreSQL remains the delivery authority. Give the worker only Redis credentials, the development namespace, the internal Express endpoint and its dedicated service secret. [EC2 runbook](docs/DELIVERY_REDIS.md)

Phase 12 deployment preparation is tracked in [the deployment runbook](docs/DEPLOYMENT.md). Preserve the existing Relay ingress and Redis data, and keep hosted delivery disabled until durable environment isolation and owner-controlled synthetic acceptance pass.

The owner retained the existing Sydney t3.micro and Vercel Hobby for eligible non-commercial development acceptance. Combined capacity and hosted acceptance remain open. Public commercial release requires a commercially eligible Vercel plan or owner approval to evaluate an eligible alternative host. No resize, additional EC2 instance, paid Vercel plan or add-on is authorized.
