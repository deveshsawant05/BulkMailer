# BulkMailer

## Local setup

The Next.js application lives in `frontend/`. The database setup script is [supabase/schema.sql](supabase/schema.sql).

1. Install Node.js 22 or newer, then run `cd frontend` and `npm ci`.
2. Run `supabase/schema.sql` once in the SQL editor of a fresh Supabase project.
3. Use [frontend/.env.example](frontend/.env.example) to create `frontend/.env.local` privately. Fill in the two required Supabase settings, and add the Gmail settings only if you need to connect a sender. Preserve any root `.env.local` during the review and transfer only relevant settings. The current app requires no retired worker credentials.
4. Verify the Supabase key type before running the app or building with real configuration. Keep credentials out of Git, logs, and coding-agent conversations. Use an authorized private channel when you need to share them.
5. From `frontend/`, run `npm run dev` and open [localhost:3000](http://localhost:3000).

From `frontend/`, use `npm run lint` and `npm run build` to check changes. Campaigns can be saved as drafts. Sending is paused while the delivery workflow is being redesigned.

### Supabase public configuration

Set `NEXT_PUBLIC_SUPABASE_URL` to an absolute HTTPS project URL without credentials, a query, or a fragment. HTTP is allowed for loopback URLs. Use a Supabase publishable key or a supported legacy `anon` JWT for `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. Next.js validates both settings before development or production compilation and rejects privileged, malformed, and unknown key classes. Restart the development server to apply changes to either public setting. The browser receives these validated values. Key classification checks structure and role, while Supabase verifies credentials and enforces user authentication and Row Level Security. Verify the key type and project at its source. [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys), [Next.js environment variables](https://nextjs.org/docs/app/guides/environment-variables)

### Optional Gmail connection

For Gmail authorization, set `GOOGLE_CLIENT_ID`, confidential `GOOGLE_CLIENT_SECRET`, and confidential `ENCRYPTION_KEY`. The app validates these settings and `GOOGLE_REDIRECT_URI` before starting authorization or exchanging a code. To use `http://localhost:3000/api/auth/gmail/callback` in development, omit the `GOOGLE_REDIRECT_URI` line from your local env file. Explicit HTTP callbacks are limited to loopback addresses in development. Production requires an explicit HTTPS callback. Use the path `/api/auth/gmail/callback` without credentials, a query, or a fragment, and match the URI registered with Google exactly. Gmail settings are needed only for the Gmail feature. [Google OAuth callback requirements](https://developers.google.com/identity/protocols/oauth2/web-server)

The app uses the UTF-8 bytes of `ENCRYPTION_KEY` directly with AES-256-GCM and requires exactly 32 bytes. For a new key, run the command below privately from `frontend/`. It uses Node's cryptographically secure random generator and encodes 24 random bytes as 32 unpadded Base64url characters. Those ASCII characters are the 32 UTF-8 bytes the app uses. Keep the value as generated. Hex-encoding 32 random bytes would produce a 64-byte text value.

```sh
node -e "require('node:fs').writeFileSync('.env.generated-key.local', 'ENCRYPTION_KEY=' + require('node:crypto').randomBytes(24).toString('base64url') + '\n', { flag: 'wx', mode: 0o600 })"
```

The command creates a new ignored local file without printing the key or overwriting an existing file. Privately copy the generated entry into `frontend/.env.local` and remove the temporary file once you have saved the entry.
