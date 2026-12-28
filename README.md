# BulkMailer

## Local setup

1. Install Node.js 22 or newer and run `npm ci`.
2. Run `supabase/schema.sql` once in the SQL editor of a fresh Supabase project.
3. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in `.env.local`.
4. To connect Gmail, set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `ENCRYPTION_KEY`. Use a securely generated 32-byte value for the encryption key. Register `http://localhost:3000/api/auth/gmail/callback` with Google for local development and set `GOOGLE_REDIRECT_URI` when using a different callback URL.
5. Run `npm run dev` and open [localhost:3000](http://localhost:3000).

Use `npm run lint` and `npm run build` to check changes. Campaigns can be saved as drafts. Sending is paused while the delivery workflow is being redesigned.
