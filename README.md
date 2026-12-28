# BulkMailer

## Local setup

The Next.js application lives in `frontend/`. The database setup script is at `supabase/schema.sql` from the repository root.

1. Install Node.js 22 or newer, then run `cd frontend` and `npm ci`.
2. Run `supabase/schema.sql` once in the SQL editor of a fresh Supabase project.
3. If you already have a root `.env.local`, move it privately to `frontend/.env.local`. Otherwise, create `frontend/.env.local` and set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. Git ignores the file in both locations.
4. To connect Gmail, set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `ENCRYPTION_KEY`. Use a securely generated 32-byte value for the encryption key. Register `http://localhost:3000/api/auth/gmail/callback` with Google for local development and set `GOOGLE_REDIRECT_URI` when using a different callback URL.
5. From `frontend/`, run `npm run dev` and open [localhost:3000](http://localhost:3000).

From `frontend/`, use `npm run lint` and `npm run build` to check changes. Campaigns can be saved as drafts. Sending is paused while the delivery workflow is being redesigned.
