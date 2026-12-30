# BulkMailer backend

From `backend/`, use Node.js 24.15.0 and run `npm ci`. Copy [.env.example](.env.example) to an ignored `.env` file or set the same variables in the process environment. Provide an approved Supabase project origin and its publishable or legacy `anon` key. The HTTP listener defaults to `127.0.0.1:4000`. Explicit `HOST=0.0.0.0` allows container binding. Set a valid `PORT` from 1 to 65535. Supabase origins use HTTPS or literal loopback HTTP. Submit only the origin, without a path, credentials, query, or fragment.

- `npm run dev` runs TypeScript in Node watch mode. Restart it after changing `.env` or the process environment.
- `npm run build` emits `dist/` without runtime configuration. `npm start` runs the compiled service.
- `npm run lint`, `npm run typecheck`, `npm run format:check`, and `npm test` verify the backend. `npm run format` applies the formatter. Tests use loopback fixtures and synthetic credentials.

`GET /health` returns `{"data":{"status":"ok"}}` for process liveness. `GET /api/v1/me` requires a verified Supabase user access token and returns `{"data":{"id":"<uuid>"}}`. Requests use server-generated IDs. See the [OpenAPI contract](openapi.yaml) and [architecture](../docs/ARCHITECTURE.md).

The listener applies request and header deadlines and drains connections on supported termination signals. Authentication calls the configured Supabase Auth project on every protected request with a two-second deadline. The service uses no production identity stub. Review [security requirements](../docs/SECURITY.md) before exposing the listener outside local development.

Configure the two restricted PostgreSQL pools with `BULKMAILER_DATABASE_URL` and `BULKMAILER_GMAIL_WRITER_DATABASE_URL`. The Gmail role executes only the Phase 5 private routines. Configure optional Gmail OAuth separately in the backend environment. Each pool permits four connections, with a three-second acquisition deadline, a five-second PostgreSQL statement timeout and a six-second driver query timeout. Use direct or session-pooler URLs with explicit login, password and database name. TLS verifies the certificate and hostname. Loopback development and test databases may use plain TCP. Set `NODE_EXTRA_CA_CERTS` before startup when the approved endpoint requires an additional CA. See the [hosted cutover runbook](../docs/phases/phase-4-hosted-cutover.md).
