# Architecture

## Current application

`frontend/` is one Next.js App Router application. Pages and React components use browser Supabase Auth, route handlers and server actions use a cookie-scoped server client, and [`src/proxy.ts`](../frontend/src/proxy.ts) refreshes sessions and redirects signed-out requests. Server actions verify users and Postgres RLS applies to user-scoped queries. Google application sign-in goes through Supabase and [`/auth/callback`](../frontend/src/app/auth/callback/route.ts).

```mermaid
flowchart LR
  Browser --> Next[Next.js pages, proxy and server actions]
  Browser --> Auth[Supabase Auth]
  Next --> Auth
  Next --> DB[Supabase PostgreSQL with RLS]
  Browser --> Editor[Unlayer editor]
  Next --> Google[Google Gmail authorization]
```

- [Gmail routes](../frontend/src/app/api/auth/gmail/) implement sender authorization independently of application sign-in. The callback exchanges the code, encrypts both tokens with AES-256-GCM, and upserts a connection. The connection list projects account metadata.
- [Template UI](../frontend/src/components/templates/) and [actions](../frontend/src/app/actions/templates.ts) manage reusable design metadata, subjects, and rendered HTML. [Campaign actions](../frontend/src/app/actions/campaigns.ts) prepare recipients and call the draft transaction. [Dashboard actions](../frontend/src/app/actions/dashboard.ts) read counts and recent records. No delivery worker runs.
- [Next config](../frontend/next.config.mjs) validates public Supabase settings before bundling. [Configuration modules](../frontend/src/lib/config/) separate the browser-safe accessor from server-only Gmail settings. See [database behavior](DATABASE.md) and [open security boundaries](SECURITY_FINDINGS.md).

## Approved future direction

The frontend is intended for Vercel. An EC2-hosted backend behind Nginx will own business rules, database access, and credentials. Docker Compose will run the backend and isolated workers. Redis and BullMQ will support delivery, with workers using approved backend interfaces. Supabase Auth and PostgreSQL remain the approved services. Future MCP access is optional and would use authenticated backend APIs. The backend framework, contracts, and deployment details will be decided in later phases.
