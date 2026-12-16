# DevShowcase

A platform where developers showcase their projects and get discovered by clients worldwide.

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

`manifest.webmanifest` and the icons in `icons/` make the site installable from Chrome and Safari. On Android, use Chrome menu → **Install app** (or **Add to Home screen**). On iPhone, use Safari Share → **Add to Home Screen**. Installed pages open in standalone mode with a dark status bar. There is no service worker, so offline caching is not enabled yet.

## Backend

- **Supabase project:** `https://embhkmxkuprdjkspsdii.supabase.co` (publishable key is embedded in the client pages; it is not a secret).
- **Database migration:** `supabase/migrations/20261216000000_security_hardening.sql`. It contains RLS policies, column privileges, write guards, input constraints, storage bucket limits and policies, the atomic `toggle_reaction` and `record_project_view` RPCs, and notification triggers. It is already applied to production. For a new environment, run it in the Supabase SQL Editor before deploying.
- **Edge Function:** `supabase/functions/delete-account/index.ts`. Deploy with `supabase functions deploy delete-account`. `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided by the Supabase runtime.
- **Image uploads:** JPG, PNG, or WebP only, max 2 MB. Files are stored under `<user_id>/...` in the `avatars` and `project-images` buckets with random names.

## Environment variables (Vercel)

Set these in Project → Settings → Environment Variables:

| Name | Required | Notes |
| --- | --- | --- |
| `GROQ_KEY_1`, `GROQ_KEY_2` | Yes | Used by `/api/chat` (fallback keys) |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Optional | Shared distributed rate limit for `/api/chat` |
| `CHAT_DAILY_LIMIT` | Optional | Global daily chat cap, e.g. `5000`. `0` or unset means off |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Optional | Kept for older setups; the API functions use a fixed origin and the publishable key |

After changing environment variables, redeploy the latest Production deployment.

## Local preview

The site is static. Serve the repo root with any static server, for example:

```bash
python3 -m http.server 3000
```

The `api/` functions need Vercel (`vercel dev`) or the deployed site.

## Security notes

- Never commit secrets. `.env*` files are ignored.
- `/api/chat` rate limit uses Upstash when configured and falls back to in-memory otherwise.
- CSP and security headers are set in `vercel.json`. CSP allows no third-party scripts, styles, or fonts.
- Reaction counts, view counts, and project writes are protected on the database side (RPCs, triggers, RLS).
- Profile location coordinates are not exposed in public project reads.
- Supabase Auth settings (email confirmation, password length, rate limits, leaked-password protection where the plan allows) are configured in the Supabase Dashboard, not in code.

## Smoke test after deploy

- `GET /dashboard` redirects to `/devshowcase-dashboard.html`.
- Home page preview cards load 4 projects with real images and open the matching gallery project.
- Gallery loads; reactions toggle by exactly 1; comments post and notify the project owner.
- Image and avatar upload work for JPG/PNG/WebP up to 2 MB.
- Profile save, project add/edit/delete, and notifications "mark read" work.
- Chat rate limit returns `429` after the allowed number of messages.
- Delete Account calls the Edge Function, returns `200`, and signs the user out.
