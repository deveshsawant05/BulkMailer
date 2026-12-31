# BulkMailer

BulkMailer is a pre-release app for reusable email templates and personalized campaigns. It supports Supabase sign-in, email verification and recovery, Google sign-in, separate Gmail sender authorization, template editing in Unlayer, and basic dashboard statistics. Express owns application data persistence. Development delivery uses a local worker and EC2 Redis. Hosted and live delivery acceptance remain open, and public deployment is blocked by [open security findings](docs/SECURITY_FINDINGS.md).

## Local setup

The Next.js application lives in `frontend/` and uses the Supabase Auth project configured in `frontend/.env.local`. Express lives in `backend/` and uses two separately restricted PostgreSQL connections to the same project. Reuse the existing configuration if available.

1. Install Node.js 24.15.0 and run `npm ci` in each package.
2. For a fresh authorized Supabase project, use the [versioned database migrations](supabase/migrations/). The configured development project already has the Phase 4 schema. [Database inventory](docs/DATABASE.md)
3. Copy [frontend/.env.example](frontend/.env.example) to the ignored `frontend/.env.local`. Set the hosted Supabase project URL, publishable key, and `AUTH_APP_ORIGIN`. Use `http://127.0.0.1:3001` if port 3000 is occupied. Set `AUTH_RECOVERY_SIGNING_KEY` to enable password recovery.
4. Verify the Supabase key type before running the app or building with real configuration. Keep credentials out of Git, logs, and coding-agent conversations. Use an authorized private channel when you need to share them.
5. From `frontend/`, run `npm run dev -- --hostname 127.0.0.1 --port 3000` for the usual development origin. Enable Google in Supabase, add `http://127.0.0.1:3000/auth/callback`, `http://127.0.0.1:3000/auth/verify/link`, and `http://127.0.0.1:3000/auth/recovery/link` to the Supabase redirect allowlist, and register your Supabase project's OAuth callback with Google. Keep the Google client secret in Supabase. [Auth configuration](docs/AUTH_DEPLOYMENT.md)

From `frontend/`, use `npm run lint` and `npm run build` to check changes. Campaigns can be saved as drafts. Delivery is disabled by default.

Application registration, login, and recovery use the trusted `AUTH_APP_ORIGIN`. Configure it and a separate recovery signing key privately with [the frontend environment example](frontend/.env.example). For local authentication testing and hosted release prerequisites, use the [testing guide](docs/TESTING.md) and [authentication configuration guide](docs/AUTH_DEPLOYMENT.md).

### Express backend

Configure database URLs, and Supabase Auth settings privately using [backend/.env.example](backend/.env.example). Start Express from `backend/` with `npm run dev`. The development listener defaults to `127.0.0.1:4000`. Set `NODE_EXTRA_CA_CERTS` to the verified provider CA before startup when required by the endpoint. Use `npm run build` and `npm start` for compiled startup. [Backend guide](backend/README.md), [API contract](backend/openapi.yaml)

Set the server-only frontend `BACKEND_BASE_URL` to `http://127.0.0.1:4000` in development. Use HTTPS in production. Templates, campaigns, sender metadata and dashboard actions require Express. [API client](frontend/src/lib/backend/client.ts)

### Supabase public configuration

Set `NEXT_PUBLIC_SUPABASE_URL` to an absolute HTTPS project URL without credentials, a query, or a fragment. HTTP is allowed for loopback URLs. Use a Supabase publishable key or a supported legacy `anon` JWT for `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. Next.js validates both settings before development or production compilation and rejects privileged, malformed, and unknown key classes. Restart the development server to apply changes to either public setting. The browser receives these validated values. Key classification checks structure and role, while Supabase verifies credentials and enforces user authentication and Row Level Security. Verify the key type and project at its source. [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys), [Next.js environment variables](https://nextjs.org/docs/app/guides/environment-variables)

### Optional Gmail sender authorization

Apply the Phase 5 migration before running this version against an existing application database. Configure the four `GMAIL_*` settings in the backend only. Give the Gmail sender integration its own Google OAuth project, separate from Supabase sign-in and from any legacy project with broader consent. Register the exact Next.js callback `/api/auth/gmail/callback` on the same origin as `AUTH_APP_ORIGIN`. Production requires HTTPS. Local development allows loopback HTTP. Gmail authorization requests `openid`, `email` and `gmail.send`. [Google web server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server)

Generate `GMAIL_ENCRYPTION_KEY` privately as 32 random bytes encoded with unpadded base64url. Keep it with backend secrets and use a new key for Phase 5. Legacy connections require reauthorization. Changing the key invalidates stored Phase 5 credentials. For example, run this from `backend/` and copy the entry privately into the ignored `.env` file.

```sh
node -e "require('node:fs').writeFileSync('.env.generated-key.local', 'GMAIL_ENCRYPTION_KEY=' + require('node:crypto').randomBytes(32).toString('base64url') + '\n', { flag: 'wx', mode: 0o600 })"
```

External Google OAuth projects in Testing mode typically issue Gmail refresh tokens that expire after seven days. Restrict test users to the authorized accounts and complete the applicable Google consent and verification requirements before public release. [Google OAuth token expiration](https://developers.google.com/identity/protocols/oauth2#expiration)
## Development and checks

Use Node.js 24.15.0 and its bundled npm to reproduce CI for all three packages. Each package has lint, typecheck, format verification, tests, and a production build. The [testing guide](docs/TESTING.md) covers package-specific commands, browser and security checks, and the frontend/backend contract suite.

## Repository guide

- `frontend/` holds the Next.js app, npm tooling, and tests.
- `backend/` holds the independently installable Express app, OpenAPI contract, and HTTP tests.
- `worker/` holds the independent BullMQ consumer and its own npm tooling. [Worker commands](worker/README.md)
- `supabase/migrations/` holds the schema and permissions for a fresh application database. [Database requirements](docs/DATABASE.md)
- `docs/` holds [architecture](docs/ARCHITECTURE.md), [status](docs/PROJECT_STATUS.md), [roadmap](docs/ROADMAP.md), [conventions](docs/CONVENTIONS.md), [UI standards](docs/UI_UX.md), [technical debt](docs/TECHNICAL_DEBT.md), [security](docs/SECURITY.md), and [CI](docs/CI.md) guidance.
- [AGENTS.md](AGENTS.md) and the [handoff](docs/HANDOFF.md) guide coding sessions. The [product requirements](docs/PRODUCT_REQUIREMENTS.md) track scope and open decisions.

### Campaign delivery development

Open the existing EC2 SSM tunnel and start Next.js, Express, and the worker in separate terminals. Keep delivery disabled against any database that lacks the Phase 10 migration. [Exact startup commands](docs/DELIVERY_REDIS.md#windows-development) · [Phase 10 verification](docs/phases/phase-10-completion.md)

## Deployment preparation

See the [Phase 12 deployment runbook](docs/DEPLOYMENT.md) for the independent backend and worker images, the Sydney EC2 preflight, infrastructure configuration and hosted acceptance gates.
