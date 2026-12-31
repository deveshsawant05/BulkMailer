# Technical debt

| ID | Evidence and impact | Deferred work |
| --- | --- | --- |
| ARCH-001 | Strict TypeScript covers TypeScript modules. Existing JSX and JS are outside global `checkJs`. | Incremental migration in relevant feature phases. |
| ARCH-002 | The dashboard, campaign and template actions now share the [verified-user helper](../frontend/src/lib/supabase/identity.ts). | Resolved for these application actions in Phase 3. Phase 5 uses the shared session transport and independently verified Express bearer identity for Gmail sender authorization. |
| ARCH-003 | [Supabase clients](../frontend/src/lib/supabase/) serve Auth. Express SQL uses explicit projections and the Next server client validates the wire DTOs. | Phase 4 removes frontend business-data queries. Review the benefit of generated database types when later phases expand SQL access. |
| ARCH-004 | [Campaign updates](../frontend/src/app/actions/campaigns.ts) use an `any` payload. | Phase 9 alongside campaign validation and persistence review. |
| ARCH-005 | The [Visual editor](../frontend/src/components/templates/visual-editor.tsx) uses typed application handles and a provider SDK bridge. | Before release, verify the Unlayer provider configuration, bridge behavior and browser policies on the production editor origin. |
| ARCH-006 | [`TemplateForm`](../frontend/src/components/templates/template-form.jsx) coordinates input, editor state, rendering, and writes. | Phase 6 when feature responsibilities are reviewed. |
| ARCH-007 | Demo components such as the [landing map](../frontend/src/components/landing-page/world-map.tsx) have no known active route consumers. | Verify actual usage during feature cleanup. |
| ARCH-008 | Imports mix aliases and cross-directory relative paths. | Adopt [conventions](CONVENTIONS.md) in modules touched by feature work. |

Phase 9 uses a 5,000-row campaign workbook ceiling, a 512 KiB import ceiling, a 960 KiB save ceiling and five addresses each for CC and BCC. These are development safeguards. Reassess commercial limits using representative real data and delivery requirements. Provider-wide bounce, complaint and opt-out enforcement belongs to delivery work. [Phase 9 verification](phases/phase-9-progress.md)

Phase 8 needs production cleanup scheduling and monitoring, advance expiry notices, malware detection, provider-specific validation of the final serialized message, and an owner decision on abandoned draft retention. Future sending and subscription phases own terminal-state initialization and retention entitlement selection. [Attachment storage](ATTACHMENT_STORAGE.md)

See the status and deferred work for each item. Their scope is separate from [security remediation](SECURITY_FINDINGS.md).

Phase 2 keeps the Next.js key pre-bundle guard in place and maintains equivalent key classification in the independently installable backend. The contract suite checks both against the same fixture matrix when either boundary changes. Current first-party backend TypeScript is strict, with `skipLibCheck` for the Supabase SDK's conflicting WebAuthn declaration. Revisit that setting when the SDK declaration is compatible with the compiler's WebAuthn types.

Phase 5 retires frontend Google credential handling and the temporary bridge. It leaves the Phase 4 profile and preference foundations for a separate account-settings scope. The eventual delivery implementation must consume verification usage by shared mailbox and revisit credential refresh and authorization status at send time.

## Delivery follow-up

Phase 11 retains scheduling, retry rules, provider-directed waits and release verification of the local quota and operator reconciliation changes. Before production, verify sustained AOF rewrite behavior at the target EC2 memory budget and the production network and credentials. [Phase 11 progress](phases/phase-11-progress.md) · [EC2 runbook](DELIVERY_REDIS.md)

## Phase 11 release follow-up

Verify the Google Cloud project's case-specific API quota configuration before wider sending. Phase 11 retains conservative application limits and captures platform email notification intent. Platform email delivery and monitored attachment and notification maintenance need production infrastructure. [Phase 11 evidence](phases/phase-11-progress.md)

## Phase 12 deployment gaps

The confirmed Vercel request and response cap blocks published attachment limits and maximum template image uploads. The delivery scheduler and worker still enforce development-only configuration. Hosted upload compatibility and durable environment isolation are open Phase 12 implementation items. [Phase 12 checkpoint](phases/phase-12-progress.md)
