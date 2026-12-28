# 0001 · Engineering foundation and service boundaries

**Status:** Repository and tooling decisions implemented. Service separation approved as future direction.

BulkMailer began as one Next.js application. An incremental relocation to `frontend/` preserves routes, schema, and assets while preparing the repo for later service boundaries. A rewrite or new workspace orchestration would add scope without solving the current engineering needs.

Retain npm and its lockfile, use strict TypeScript for new app code, and migrate JavaScript during feature work. Validate browser-safe configuration before bundling and keep private Gmail configuration server-only. Work on `main` with authorized local checkpoints so each change is reviewable and reversible.

Implement CI in Phase 1 and defer deployment automation. Later, centralize business rules and data access in a backend and isolate workers behind approved interfaces. The current Next.js application continues to own its existing server behavior until those boundaries are approved and implemented.

See [current and future architecture](../ARCHITECTURE.md) and [roadmap](../ROADMAP.md).
