# DevShowcase Platform

Static HTML/CSS/JS site on Vercel, Supabase for Auth/Postgres/Storage, and three Vercel Serverless Functions in `api/`.

## Security hardening branch

This branch adds:

- RLS policies, column privileges, write guards, input constraints, and storage policies: `supabase/migrations/20261216000000_security_hardening.sql`.
- Atomic reaction RPC `toggle_reaction` (replaces `react_to_project` and removes client-supplied `p_delta`).
- Server-side view recording and notification triggers; clients no longer insert notifications or profile views directly.
- `latitude` / `longitude` removed from public project reads and from client metadata writes.
- Image uploads restricted to JPG/PNG/WebP, max 2MB, in per-user folders with random names.
- Security headers + CSP and `/dashboard` redirect in `vercel.json`; old Netlify `_redirects` removed.
- `/api/chat`: distributed rate limit support (Upstash Redis REST), user-only history, `x-real-ip` only.
- `/api/profile-meta`: fixed site origin (no Host / X-Forwarded-* fetch base).
- `/api/sitemap`: paginated fetch and XML escaping.
- Missing `delete-account` Edge Function added in `supabase/functions/delete-account/index.ts`.

## Apply in this order (important)

The new frontend calls `toggle_reaction` and `record_project_view`, and stops direct writes to some tables. Apply the database migration **before** merging/deploying this branch to production.

1. Apply the migration:
   - Supabase Dashboard -> SQL Editor -> paste `supabase/migrations/20261216000000_security_hardening.sql` -> Run, or
   - `supabase db push` if the project is linked to the Supabase CLI.
2. Deploy the Edge Function (needs Supabase CLI login or Dashboard):
   - `supabase functions deploy delete-account`
   - `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided by the Supabase Edge Function runtime.
3. Set Vercel environment variables (Project -> Settings -> Environment Variables):
   - `GROQ_KEY_1`, `GROQ_KEY_2` (already used by `/api/chat`)
   - Optional shared rate limit: `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`
   - Optional global daily chat cap: `CHAT_DAILY_LIMIT` (for example `5000`; `0` or unset = off)
4. Deploy / merge the branch.
5. Configure Supabase Auth settings in the Dashboard (not code):
   - Email provider: minimum password length 10, leaked-password protection ON.
   - OTP expiry 3600 seconds.
   - Rate limits: sign in 30/hour, token verify 30/hour, signup 10/hour, recovery 3/hour.
   - Turn on automated backups / PITR if the project plan supports it.

## Post-deploy smoke test

- `GET /dashboard` redirects to `/devshowcase-dashboard.html`.
- Gallery loads, with no `latitude` / `longitude` in the network response.
- Reaction toggle increments and decrements by exactly 1; repeat quickly does not double-count.
- Comment posts, appears in the list, and creates one notification for the project owner.
- Opening a project creates a profile view + one notification (rate-limited to once per 10 minutes per project).
- Image and avatar upload work only for JPG/PNG/WebP up to 2MB; files land under `<user_id>/...` in Storage.
- Profile save, project add/edit/delete, and notifications "mark read" work.
- Delete Account calls the Edge Function and returns 200, then signs the user out.

## Environment files

No secrets are committed. `.env*` files are ignored. See `.env.example` for variable names only.
