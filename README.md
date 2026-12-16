# DevShowcase

A platform where developers showcase their projects and get discovered by clients worldwide.

For the full status, handover notes, and remaining setup steps, see [`HANDOVER.md`](HANDOVER.md).

Static HTML/CSS/JS frontend hosted on Vercel, with Supabase for Auth, Postgres, and Storage. Serverless functions in `api/` handle chat, profile metadata, and the sitemap.

## Pages

| Page | Purpose |
| --- | --- |
| `index.html` | Landing page with live project preview, auth modal, and signup flow |
| `devshowcase-gallery.html` | Public project gallery, project modal, reactions, and comments |
| `devshowcase-developers.html` | Developer directory with search and filters |
| `devshowcase-dashboard.html` | Signed-in dashboard: profile, projects, notifications, account |
| `devshowcase-profile-template.html` | Public developer profile page |
| `devshowcase-help.html` | Help and FAQ |
| `devshowcase-legal.html` | Privacy Policy and Terms |
| `404.html` | Not-found page |

Routes: `/dashboard` redirects to `devshowcase-dashboard.html`; `/api/profile-meta?u=<user_id>` serves profile meta tags; `/api/sitemap` serves the sitemap; `/api/chat` serves the support chat.

## Installable app (PWA)

### Self-hosted assets

Fonts (Satoshi, JetBrains Mono), the Font Awesome icon subset, and Supabase JS are stored in `assets/` and `vendor/`. Pages do not load fonts, icons, or scripts from third-party CDNs. The CSP in `vercel.json` allows only self-hosted scripts, styles, and fonts.

`assets/css/icons.css` and the Font Awesome fonts contain only the icons used today. If you add a new `fa-*` icon to a page, add its rule to `assets/css/icons.css` and its glyph to the matching font file, or the icon will not show.

`manifest.webmanifest` and the icons in `icons/` make the site installable from Chrome and Safari. On Android, use Chrome menu → **Install app** (or **Add to Home screen**). On iPhone, use Safari Share → **Add to Home Screen**. Installed pages open in standalone mode with a dark status bar.

`sw.js` (registered by `assets/js/pwa.js` on every page) caches the pages, styles, fonts, icons, and self-hosted scripts for offline use. Page navigations are network-first so fresh HTML wins when online; static assets are stale-while-revalidate. Supabase, `/api/`, and cross-origin requests are never cached. Bump `CACHE_VERSION` in `sw.js` when changing the precache list. `/sw.js` is served with `Cache-Control: no-cache` from `vercel.json` so updates reach browsers quickly.

## Backend

- **Supabase project:** `https://embhkmxkuprdjkspsdii.supabase.co` (publishable key is embedded in the client pages; it is not a secret).
- **Database migrations:** run these files in the Supabase SQL Editor in order before deploying:
  1. `supabase/migrations/20261216000000_security_hardening.sql` — RLS policies, column privileges, write guards, input constraints, storage bucket limits and policies, the atomic `toggle_reaction` and `record_project_view` RPCs, and notification triggers.
  2. `supabase/migrations/20261216000200_rate_limits.sql` — private `rate_limit_buckets` table, `consume_rate_limit()`, reaction rate limits (30/min and 240/hour per user, 10/min per user + project), and comment rate limits (5 per 10 min per commenter, 3 per 10 min per commenter + project, 30 per 10 min per project). It also stores `auth.uid()` on signed-in comments.
  3. `supabase/migrations/20261216000300_activity_replies.sql` — comments disappear after 24 hours, owner replies (`parent_id`, `is_owner`), reaction actor names (`actor_name`), and project viewer details (`project_id`, `viewer_name`, `created_at` on `profile_views`).
  4. `supabase/migrations/20261216000400_comment_moderation.sql` — lets signed-in users delete their own comments and lets project owners delete any comment on their projects (database-enforced through RLS). Replies are removed with their parent comment.
- **Edge Function:** `supabase/functions/delete-account/index.ts`. Deploy with `supabase functions deploy delete-account`. `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided by the Supabase runtime.
- **Image uploads:** JPG, PNG, or WebP only, max 2 MB. Files are stored under `<user_id>/...` in the `avatars` and `project-images` buckets with random names.

## Environment variables (Vercel)

Set these in Project → Settings → Environment Variables:

| Name | Required | Notes |
| --- | --- | --- |
| `GROQ_KEY_1`, `GROQ_KEY_2` | Yes | Used by `/api/chat` (fallback keys) |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Optional | Shared distributed rate limit for `/api/chat` |
| `CHAT_DAILY_LIMIT` | Optional | Global daily chat cap, e.g. `5000`. `0` or unset means off |
| `SENTRY_DSN` | Optional | Sentry DSN for `/api/log-error` and `/api/chat` server errors. Without it, errors stay in Vercel logs |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Optional | Kept for older setups; the API functions use a fixed origin and the publishable key |

After changing environment variables, redeploy the latest Production deployment.

## Local preview

The site is static. Serve the repo root with any static server, for example:

```bash
python3 -m http.server 3000
```

The `api/` functions need Vercel (`vercel dev`) or the deployed site.

## Automated checks

No dependencies to install; use Node 22+ (CI uses Node 22).

```bash
node scripts/check.mjs
node --test
```

- `scripts/check.mjs` validates the JSON configs, inline and external JS syntax, local asset references, security headers, absence of browser popups (`alert`/`confirm`/`prompt`), and the service worker precache list when `sw.js` exists.
- `node --test` runs the API handler tests in `tests/api.test.mjs` (origin checks, payload validation, sanitization, and rate limits for `/api/log-error` and `/api/chat`).
- GitHub Actions runs both on every pull request and on pushes to `main` (`.github/workflows/ci.yml`).

## Security notes

- Never commit secrets. `.env*` files are ignored.
- `/api/chat` and `/api/log-error` rate limits use in-memory counters. `/api/chat` uses Upstash when configured.
- CSP and security headers are set in `vercel.json`. The only third-party script and frame origin is Cloudflare Turnstile (`https://challenges.cloudflare.com`).
- Reaction counts, view counts, and project writes are protected on the database side (RPCs, triggers, RLS).
- Comment deletion is enforced by RLS: only the signed-in comment author or the owner of the project can delete a comment.
- Reaction and comment rate limits are enforced in Postgres, so they also apply when someone calls the Supabase API directly.
- Profile location coordinates are not exposed in public project reads.
- Browser errors go to `/api/log-error`. The monitor strips emails, tokens, and query strings and never sends cookies or form input. With `SENTRY_DSN` set, events go to Sentry; without it, sanitized JSON lines appear in Vercel logs.
- Supabase Auth settings (email confirmation, password length, rate limits, leaked-password protection where the plan allows) are configured in the Supabase Dashboard, not in code.

## Security setup checklist (Dashboard)

Do these steps once. They use Dashboard settings and keys that are not stored in git.

### 1. Apply the database migrations

Open Supabase Dashboard → SQL Editor, paste `supabase/migrations/20261216000200_rate_limits.sql`, and run it. Then paste `supabase/migrations/20261216000300_activity_replies.sql` and run it. Wait for `Success` before deploying the frontend.

### 2. CAPTCHA on auth (Cloudflare Turnstile + Supabase)

1. In Cloudflare Dashboard → Turnstile → Add widget, add `devshowcase.braxcode.com` (and `localhost` for local tests). Copy the **Site Key** and **Secret Key**.
2. Put the Site Key in `index.html` in `<meta name="turnstile-site-key" content="...">`. The Site Key is public. Deploy this change first.
3. In Supabase Dashboard → Authentication → Bot and Abuse Protection (some dashboards show Attack Protection), turn on **Enable CAPTCHA protection**, choose **Cloudflare Turnstile**, paste the **Secret Key**, and save.
4. Put the Secret Key only in Supabase. Never put it in a file, chat, or Vercel variable.

The widget appears on sign-in, sign-up step 2, forgot-password, and the password-reset modal. Do not turn on Supabase CAPTCHA before step 2 is deployed, or sign-in and sign-up will fail with a CAPTCHA error. If the site key is empty, the frontend skips the widget and works as before.

### 3. Supabase Auth settings

- **Authentication → Sign In / Providers → Email:** turn **Confirm email** on, turn **Secure email change** on, and set **Minimum password length** to at least `8` (the form also requires 8).
- **Authentication → Sessions:** keep a short JWT expiry (for example `3600` seconds) and enable time-boxed sessions if your plan shows it.
- **Authentication → Rate Limits:** keep the default limits or tighten sign-up, sign-in, and password-recovery limits. These are enforced by Supabase, so they also block direct API calls.
- **Authentication → URL Configuration:** set Site URL to `https://devshowcase.braxcode.com`. Keep only the production and localhost URLs in Redirect URLs.
- **Leaked password protection:** turn it on if your plan includes it.
- **Custom SMTP:** connect a real SMTP provider so confirmation and reset emails arrive reliably.

### 4. Backups

- Open Supabase Dashboard → Database → Backups and confirm scheduled backups are active for the project.
- On a plan with Point-in-Time Recovery, turn PITR on. PITR lets you restore to a moment before a bad delete or bad migration.
- If your plan has no managed backups, schedule `pg_dump` from a trusted machine or CI job. Keep the database password in that tool's secret store, not in this repo.
- Test a restore into a separate Supabase project at least every few months. A backup you never restored is not verified.

### 5. Error monitoring (Sentry)

1. Create a Sentry project for Node.js / JavaScript and copy its DSN.
2. In Vercel → Project → Settings → Environment Variables, add `SENTRY_DSN` for Production (and Preview if you want). Redeploy.
3. Without `SENTRY_DSN`, `/api/log-error` and `/api/chat` still log errors in Vercel → Logs.

## Smoke test after deploy

- `GET /dashboard` redirects to `/devshowcase-dashboard.html`.
- Home page preview cards load 4 projects with real images and open the matching gallery project.
- Gallery loads; reactions toggle by exactly 1; comments post and notify the project owner.
- Image and avatar upload work for JPG/PNG/WebP up to 2 MB.
- Profile save, project add/edit/delete, and notifications "mark read" work.
- Chat rate limit returns `429` after the allowed number of messages.
- Delete Account calls the Edge Function, returns `200`, and signs the user out.
- With CAPTCHA on, sign-in, sign-up, forgot-password, and reset-password all show the Turnstile widget and succeed. A direct `POST /auth/v1/signup` without a token fails with a CAPTCHA error.
- 4 quick comments with the same name on one project: the first 3 post, the 4th shows the rate-limit toast. 11 quick toggles on one project: the 11th shows the rate-limit toast. Use your own test project so you can delete the test comments afterwards.
- Project owner can delete a comment (and its replies) from the dashboard Activity panel or the gallery project modal; a signed-in commenter can delete their own comment. Anonymous visitors do not see the Delete button.
- In the browser console on any page, run `setTimeout(() => { throw new Error("test-monitor") }, 0)`. Check the Sentry issue or the Vercel log line `client-error`. The payload must not contain cookies or form input.
- `POST /api/log-error` from a different origin returns `403`.
