# Roadmap

| Phase | Scope and dependencies |
| --- | --- |
| 0 | Baseline and recovery checkpoints. |
| 1 | Repository structure and engineering foundation. |
| 2 | Centralized backend foundation after Phase 1 review. |
| 3 | Authentication and authorization across the frontend/backend boundary. |
| 4 | Database and data security after identity and ownership contracts are established. |
| 5 | Sender management and Gmail integration. Development acceptance complete. [Phase 5 evidence and release gates](phases/phase-5-completion.md) |
| 6 | Templates and editors, including safe preview handling and template integration with existing campaign drafts. Owner approved implementation, including S3 for persistent email images. |
| 7 | Recipients and personalization using template and input contracts. |
| 8 | Attachment management and ownership. |
| 9 | Campaign management using sender, template, recipient, and attachment functionality. |
| 10 | Delivery engine and isolated worker after core campaign flows. |
| 11 | Scheduling, quotas, and reliability on top of the delivery engine. |
| 12 | Infrastructure and CI/CD deployment once service boundaries and release checks are ready. |
| 13 | Premium Amazon SES functionality and provider-specific controls. |
| 14 | Analytics and observability based on verified delivery data. |
| 15 | Final integration and security review before release. |

See [project status](PROJECT_STATUS.md) for completed work and [security findings](SECURITY_FINDINGS.md) for release blockers. The owner approves each phase and may revise the sequence.

The owner deferred the comprehensive authenticated redesign until major product functionality is implemented. The Phase 6 UI scope covers templates, editors and their campaign integration, guided by the [seven owner references](design/references/README.md) and [UI standard](UI_UX.md).

## Proposed placements for owner review

| Capability | Proposed phase |
| --- | --- |
| Shared authenticated application shell | Included in Phase 5 |
| Profile editing, preferences and password management | Deferred to an approved account-settings scope |
| Profile picture storage | Deferred until storage work is approved |
| Onboarding checklist | Phase 9 |
| Operational notifications | Phases 10-11 |
| Notification centre and preferences | Phase 11 |
| Owner administration and MFA | Before production activation |
| Account deletion and export | Before public release |
| Billing administration | Phase 13 |
| Final retention and cleanup verification | Phase 15 |

Future placements require separate feature approval. The [Phase 4 completion report](phases/phase-4-completion.md) records the hosted database cutover and the accepted persistence boundary.
