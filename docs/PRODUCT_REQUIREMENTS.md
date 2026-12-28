# Product requirements

BulkMailer is an individual-focused SaaS for preparing and delivering personalized bulk email. Application identity and sender authorization are separate. The app is pre-release and remains offline. The [roadmap](ROADMAP.md) defines delivery phases and the [security register](SECURITY_FINDINGS.md) defines release blockers.

| Area | Approved requirement | Implemented | Planned |
| --- | --- | --- | --- |
| Application identity | Email/password and Google sign-in for individual users. | Supabase sign-in, verification, recovery, and Google sign-in paths. | Harden auth inputs, redirects, and ownership in the auth phase. |
| Gmail | Authorize a Gmail sender separately and offer free Gmail API delivery within applicable product and provider limits. | Gmail authorization routes and connection metadata. | Harden authorization and token storage before delivery. |
| Templates | Reuse templates and personalize messages for each recipient. Offer standard and visual editors. Tiptap and Unlayer are the intended direction. | Template persistence, Unlayer visual editing, and existing personalization input. | Tiptap integration and preview isolation. |
| Recipients and files | Support CSV-based recipient import and per-recipient attachments. | Campaign drafts accept manually supplied recipient data. | CSV import, personalized delivery, and attachment management. |
| Campaigns | Prepare drafts and eventually schedule and deliver campaigns. | Draft creation and management. | Delivery engine, scheduling, and reliability. |
| Premium delivery | Use Amazon SES with managed BulkMailer sender identities and verified reply-to addresses. | Pending. | SES delivery and optional customer-verified sender domains in a later phase. |
| Subscriptions | Sell subscriptions to individuals. | Pending. | Subscription and entitlement implementation. |
| Analytics and integrations | Provide delivery analytics. MCP integration is optional. | Basic dashboard statistics. | Verified delivery analytics and potential authenticated MCP access. |

## Undecided requirements

Pricing, quotas, attachment limits, subscription rules, and campaign state transitions require owner decisions before implementation. Consult [project status](PROJECT_STATUS.md) for verification evidence. An implemented path can still require security remediation or authenticated provider testing before release.

The Phase 2 identity check is an engineering integration endpoint. No product profile screen or account-management requirements were added in this phase.
