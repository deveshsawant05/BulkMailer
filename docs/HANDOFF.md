# Session handoff

Begin here and with [project status](PROJECT_STATUS.md). Use the repository as the record of product decisions and verification. The owner approves phases and material changes. Local `main` is the working branch. The approved Phase 1 baseline is `5f208bc`. The owner has approved Phase 2 through local verification and recoverable checkpoint commits. Follow [AGENTS.md](../AGENTS.md) throughout.

## Current scope

BulkMailer is an offline, pre-release application for preparing personalized email campaigns. The Next.js app already has Supabase application auth, Gmail sender authorization, templates, campaign drafts, and dashboard statistics. Scheduling and delivery are pending. The owner reported no database records. Use only isolated resources and synthetic inputs for verification.

Phase 2 adds a standalone Express 5 service, versioned REST conventions, a liveness endpoint, a verified identity endpoint, and a server-only Next.js client. Preserve the existing application and schema while establishing this boundary. The [approved brief](phases/phase-2-requirements.md) lists acceptance criteria and exclusions. Phase 3 requires separate approval.

## Where to look

| Need | Authority |
| --- | --- |
| Implemented features and open product decisions | [Product requirements](PRODUCT_REQUIREMENTS.md) and [roadmap](ROADMAP.md) |
| Local setup and module ownership | [README](../README.md), [architecture](ARCHITECTURE.md), and [conventions](CONVENTIONS.md) |
| Identity, provider, and data-access changes | [Security requirements](SECURITY.md), [security findings](SECURITY_FINDINGS.md), and [database notes](DATABASE.md) |
| Verification commands and request boundaries | [Testing](TESTING.md) and [CI](CI.md) |
| Deferred engineering cleanup | [Technical debt](TECHNICAL_DEBT.md) |
| Prior decisions and evidence | [Phase 1 decision](decisions/0001-engineering-foundation.md) and [Phase 1 completion](phases/phase-1-completion.md) |

## Verification and working agreements

- The Phase 1 checkpoint records 39 automated tests passing on Windows and in isolated Debian Linux on Node.js 24.15.0. This is prior evidence. Run the suites relevant to your change and report actual outcomes.
- Keep `frontend/.env.local` and other private configuration out of tools, output, tests, and Git. The test suites provide documented synthetic inputs. Keep browser and database verification isolated from hosted services.
- The app remains offline. Hosted CI, authenticated provider flows, and owner credential review are pending. Public release is gated by the security register. Phase 2 authorizes public documentation and package registry access only for implementation and verification. Pushes, deployments, hosted project access, and real email remain outside scope.
- Read changed code and applicable conventions before editing. Keep the two service installations independent. Record verified behavior and limitations in the phase report and update this handoff before closing the phase.

## Next work

Implement the approved Phase 2 foundation in sequence. Run the backend and frontend verification on local Windows and isolated Linux, review CI, and scan the complete local Git checkpoints. Record gaps explicitly before requesting approval for any later phase.
