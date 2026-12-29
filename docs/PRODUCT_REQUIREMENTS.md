# Product requirements

The [complete owner-approved product requirements](BulkMailer_Product_Requirements.md) are the authoritative functional baseline for all 20 components, commercial terms, and unresolved decisions. The table below summarizes implementation status. The [UI/UX standard](UI_UX.md) governs interface design. The [Phase 4 database design](phases/phase-4-database-design.md) maps the baseline to proposed persistence. Implementation requires separate approval.

BulkMailer is an individual-focused SaaS for preparing and delivering personalized bulk email. Application identity and sender authorization are separate. The app is pre-release and remains offline. The [roadmap](ROADMAP.md) defines delivery phases and the [security register](SECURITY_FINDINGS.md) defines release blockers.

| Area | Approved requirement | Implemented | Planned |
| --- | --- | --- | --- |
| Application identity | Public signup with first name, last name, email and an eight-character minimum password. Signup verification and password recovery use single-use email links and explicit confirmation. Login uses email and password or Google. Google accounts do not require a password. | Supabase SSR authentication, verified-email access, and separate current-device and all-device logout. | The approved flow has no passwordless email login, code entry, or mandatory onboarding. Verify hosted delivery, session behavior and direct-provider profile completeness before release. |
| Gmail | Authorize a Gmail sender separately and offer free Gmail API delivery within applicable product and provider limits. | Gmail authorization routes and connection metadata. | Harden authorization and token storage before delivery. |
| Templates | Reuse templates and personalize messages for each recipient. Offer standard and visual editors. Tiptap and Unlayer are the intended direction. | Template persistence, Unlayer visual editing, and existing personalization input. | Tiptap integration and preview isolation. |
| Recipients and files | Support CSV-based recipient import and per-recipient attachments. | Campaign drafts accept manually supplied recipient data. | CSV import, personalized delivery, and attachment management. |
| Campaigns | Prepare drafts and eventually schedule and deliver campaigns. | Draft creation and management. | Delivery engine, scheduling, and reliability. |
| Premium delivery | Use Amazon SES with managed BulkMailer sender identities and verified reply-to addresses. | Pending. | SES delivery, managed address allocation and retirement, and Reply-To verification. |
| Subscriptions | Sell subscriptions to individuals. | Pending. | Subscription and entitlement implementation. |
| Analytics and integrations | Provide delivery analytics. MCP integration is optional. | Basic dashboard statistics. | Verified delivery analytics and potential authenticated MCP access. |

## Undecided requirements

Use the consolidated requirements for approved plan terms, quota baselines, and attachment limits, and its [unresolved decisions](BulkMailer_Product_Requirements.md#unresolved-decisions-do-not-invent) for details still requiring approval. Consult [project status](PROJECT_STATUS.md) for verification evidence. An implemented path can still require security remediation or authenticated provider testing before release.

The Phase 2 identity check is an engineering integration endpoint. No product profile screen or account-management requirements were added in this phase.

## Phase 3 acceptance evidence

The owner approved the authentication interface. Forgot Password also uses the shared left brand card at the owner’s request. On 2026-12-29, the explicitly approved owner account completed hosted registration, email-link confirmation, password login, Google callback, recovery email and password reset; current-device logout and the separate all-device confirmation returned to sign-in. The owner entered credentials privately. Production deployment controls and provider-level profile completeness remain release requirements; see the [completion report](phases/phase-3-completion.md).
