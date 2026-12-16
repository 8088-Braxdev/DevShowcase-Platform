# DevShowcase — Handover Report

Date: 16 December 2026
Repo: `https://github.com/8088-Braxdev/DevShowcase-Platform`
Base branch: `main` (was at `3b241de` after PR #13 at the time of writing)

This report summarises what is finished, what was verified, what is still manual, and what the next developer (OpenCode) should do to finish the app.

Read `README.md` too. It has the setup, environment variables, and smoke test list.

---

## 1. What the app is

Static HTML/CSS/JS frontend hosted on Vercel. Backend is Supabase (Auth, Postgres, Storage) plus serverless functions in `api/` and one Supabase Edge Function for account deletion.

Pages:

- `index.html` — landing page, hero preview of 4 projects, auth modal (sign in, sign up, forgot password, reset password).
- `devshowcase-gallery.html` — public gallery, project modal, reactions, comments and replies.
- `devshowcase-developers.html` — developer directory with search and filters.
- `devshowcase-dashboard.html` — signed-in dashboard: profile, projects, activity, notifications, account.
- `devshowcase-profile-template.html` — public developer profile.
- `devshowcase-help.html` — help and FAQ with support chat.
- `devshowcase-legal.html` — Privacy Policy and Terms.
- `404.html` — not-found page.

---

## 2. Work already merged (PRs #1–#13)

| PR | Branch | Main changes |
| --- | --- | --- |
| #1 | `security-hardening` | RLS policies, column privileges, write guards, input constraints, storage limits and policies, `toggle_reaction`, `record_project_view`, notification triggers. |
| #2 | `ui-polish-phase-2` | UI fixes and layout polish. |
| #3 | `pwa-performance` | `manifest.webmanifest`, app icons, installable PWA, standalone meta tags. |
| #4 | `self-host-assets` | Fonts, icons, and Supabase JS self-hosted in `assets/` and `vendor/`. No third-party CDN scripts. |
| #5 | `fix-dashboard-icon` | Dashboard icon and welcome heading fix. |
| #6 | `ui-polish` | Removed heavy glass/glow, equalized cards, larger mobile text. |
| #7 | `subtle-bg` | Subtle static ambient background on all pages (not pure black, not heavy). |
| #8 | `security-phase-2` | Frontend Turnstile CAPTCHA code, `/api/log-error` error monitor, `/api/chat` Upstash rate limit, CSP and security headers in `vercel.json`, README security checklist. |
| #9 | `fix-help-mobile-input` | Help chat input stays above the mobile keyboard. |
| #10 | `design-palette-refresh` | Palette aligned with the red logo. |
| #11 | `ui-skeletons-cards` | Loading skeletons and equal-height project cards. |
| #12 | `dashboard-activity-chat` | Gallery Live button only when `live_link` is filled, project chat comments, 24-hour comment expiry, owner replies, dashboard Activity panel. |
| #13 | `delete-account-dialog-responsive` | Replaced browser `confirm()`/`prompt()` pop-ups with in-app dialogs (`#deleteAccountConfirm`, `#shareLinkModal`), fixed narrow-phone overflow in dashboard and gallery. |

Current PR (this branch): **Fix hero preview reactions on mobile and add handover report**

- `index.html`: on mobile the hero preview reaction pills were squeezed into circles and wrapped to two lines (each pill looked 30×40 px instead of a pill).
- Fixed with `flex-wrap: wrap`, `white-space: nowrap`, `flex-shrink: 0`, `display: inline-flex` on `.pc-reaction`, compact footer spacing on small screens, and `minmax(0, 1fr)` on the 2-column preview grid.
- Checked at 320, 360, 375, 390, 412, 768 and 1280 px: all four cards have equal height, footers line up per row, no horizontal overflow, and each reaction pill stays one line (19–22 px tall).
- Adds this `HANDOVER.md`.

### Database migrations in repo

Run these in Supabase Dashboard → SQL Editor in this order:

1. `supabase/migrations/20261216000000_security_hardening.sql`
2. `supabase/migrations/20261216000200_rate_limits.sql`
3. `supabase/migrations/20261216000300_activity_replies.sql`
4. `supabase/migrations/20261216000400_comment_moderation.sql`

Status at handover: **`20261216000200_rate_limits.sql`, `20261216000300_activity_replies.sql`, and `20261216000400_comment_moderation.sql` still need to be run by the owner** unless already done in the Dashboard. Confirm before deploying.

### Other backend pieces

- `supabase/functions/delete-account/index.ts` — must be deployed with `supabase functions deploy delete-account`.
- `api/chat.js` — chat proxy with Groq fallback keys and optional Upstash rate limit / daily cap.
- `api/log-error.js` — client error collector with sanitization; sends to Sentry only if `SENTRY_DSN` is set.
- `api/profile-meta.js` — profile meta tags.
- `api/sitemap.js` — sitemap.
- `assets/js/error-monitor.js` — browser error reporter.

---

## 3. Status of the security checklist

### 1. Apply the database migrations — MANUAL, PENDING

- Needs Supabase Dashboard → SQL Editor.
- Run `20261216000200_rate_limits.sql`, then `20261216000300_activity_replies.sql`. Wait for `Success` before deploying the frontend.
- Confirm `20261216000000_security_hardening.sql` was already applied.

### 2. CAPTCHA on auth (Cloudflare Turnstile + Supabase) — MANUAL, PENDING

The frontend code is ready. It skips the widget while the site key is empty.

1. Cloudflare Dashboard → Turnstile → Add widget for `devshowcase.braxcode.com` (and `localhost` for tests). Copy Site Key and Secret Key.
2. Put the **Site Key** in `index.html` in `<meta name="turnstile-site-key" content="">`. This key is public. Deploy first.
3. Supabase Dashboard → Authentication → Bot and Abuse Protection (some dashboards call it Attack Protection) → Enable CAPTCHA protection → Cloudflare Turnstile → paste the **Secret Key** only in Supabase. Never put the secret in a file, chat, or Vercel variable.
4. Do not turn on Supabase CAPTCHA before the site-key change is deployed, or sign-in/sign-up will fail with a CAPTCHA error.

Widget covers sign-in, sign-up step 2, forgot-password, and reset-password.

### 3. Supabase Auth settings — MANUAL, PENDING (owner asked how to set item 3)

Open Supabase Dashboard → Authentication:

- **Sign In / Providers → Email**
  - Turn **Confirm email** **on**.
  - Turn **Secure email change** **on**.
  - Set **Minimum password length** to `8` or more (the form already requires 8).
- **Sessions**
  - Set JWT expiry to `3600` seconds (or similar short value).
  - Enable time-boxed sessions if the plan shows it.
- **Rate Limits**
  - Keep the default limits, or tighten sign-up, sign-in, and password-recovery limits. Supabase enforces these, so they also block direct API calls.
- **URL Configuration**
  - Site URL: `https://devshowcase.braxcode.com`
  - Redirect URLs: only the production URL and `http://localhost:3000` (or your local port). Remove unknown URLs.
- **Leaked password protection**
  - Turn it on if the plan includes it.
- **Custom SMTP**
  - Connect a real SMTP provider (for example Resend, Brevo, SendGrid) so confirmation and password-reset emails arrive reliably. Fill sender name, sender email, host, port, username, password, then send a test email.

After saving, test sign-up, email confirmation, sign-in, and forgot-password on the deployed site.

### 4. Backups — MANUAL, PENDING

- Supabase Dashboard → Database → Backups: confirm scheduled backups are active.
- If the plan has Point-in-Time Recovery, turn PITR on.
- If no managed backups are available, schedule `pg_dump` from a trusted machine or CI job. Keep the database password in that tool's secret store, not in this repo.
- Test a restore into a separate Supabase project at least every few months.

### 5. Error monitoring (Sentry) — OPTIONAL, PENDING

1. Create a Sentry project (Node.js / JavaScript) and copy the DSN.
2. Vercel → Project → Settings → Environment Variables → add `SENTRY_DSN` for Production, then redeploy.
3. Without `SENTRY_DSN`, `/api/log-error` and `/api/chat` still write sanitized logs to Vercel → Logs.

---

## 4. What was verified

Checks done in the repo and preview browser:

- `node --check` passes on the inline scripts of `index.html`, `devshowcase-dashboard.html`, `devshowcase-gallery.html`, and `devshowcase-profile-template.html`.
- Search found no `confirm(`, `prompt(`, or `alert(` calls in `index.html` or `devshowcase-*.html`.
- Responsive audit at 320, 360, 375, 390, 412, 768, 820, 1024, 1280, and 1440 px: no horizontal overflow on public pages, gallery, and all dashboard panels after fixes.
- Delete Account dialog tested at 320, 360, and 768 px: opens without a browser dialog, fits the viewport, Escape closes and clears body overflow, mocked `500` keeps the dialog open and resets the button, mocked `200` signs out and goes to `index.html`.
- Profile share fallback modal tested at 320 px: fits the viewport and Close works.
- Hero preview cards tested at 320–1280 px after the latest fix: 4 cards, equal heights, aligned footers, pill-shaped reaction buttons, no overflow.
- No browser pop-ups remain in the templates.

Not verified (needs the owner or a real device / live backend):

- Real Supabase migrations on the production database.
- Real Turnstile sign-in/sign-up with real keys.
- Deployed `/api/chat`, `/api/log-error`, `/api/profile-meta`, `/api/sitemap`, and Edge Function `delete-account`.
- Real account deletion with a real user.
- Real phone Help keyboard test.
- Real Sentry event delivery.
- Backup restore test.

---

## 5. Remaining work checklist

Manual (owner, Dashboard / device):

1. Run pending SQL migrations in Supabase SQL Editor.
2. Create Turnstile widget, put the public Site Key in `index.html`, put the Secret Key in Supabase, enable CAPTCHA, deploy.
3. Apply Supabase Auth settings from section 3 above.
4. Confirm backups and turn on PITR if available.
5. Optional: add `SENTRY_DSN` in Vercel and redeploy.
6. Test on a real phone: Help chat input above keyboard, sign-in, sign-up, forgot-password, reset-password, image upload, delete account.
7. Run the smoke tests in `README.md` after deploy.

Possible follow-ups (not requested yet, do only if the owner asks):

- Add a service worker for offline caching (currently PWA is installable but offline cache is not enabled).
- Configure Upstash Redis for shared `/api/chat` rate limits across serverless instances. Without it, `/api/chat` uses in-memory counters.
- Add a client-side delete button for test comments, or an owner moderation tool (comments expire after 24 hours automatically).
- Add automated tests or a CI workflow.

---

## 6. Notes for OpenCode

- Reply to the owner in **Swahili**, short sentences, simple words.
- The owner merges PRs and tests on their own side. Keep each task in a separate PR. Do not push to `main` directly.
- Never put secrets in chat, files, or commands. The Supabase publishable key in the pages is public and not a secret.
- Avoid changing unrelated features. Keep the site light. Background must not be pure black and must not use heavy glow/glass effects.
- Comments disappear after 24 hours. The Live button appears only when `live_link` is filled.
- Keep browser pop-ups out of the app; use in-app dialogs.
- CRLF files: `devshowcase-gallery.html` and `devshowcase-profile-template.html` use CRLF line endings. Edit with Python `open(path, 'r', newline='')` and write back with `newline=''`, or use a careful replace.
- Use cache-busting `?v=Date.now()` when re-testing edited pages in the browser.
- Supabase project: `https://embhkmxkuprdjkspsdii.supabase.co`; publishable key `sb_publishable_B9vhC35VSzJ3VskrtSETYw_ueSS6p1e` (public).
- Local preview: `python3 -m http.server 3000` from the repo root. The `api/` functions need Vercel.
- If the preview browser shows "No projects yet" while curl works, clear the site's `localStorage` (a stale Supabase auth token may cause 401). This is a preview-state issue, not an app bug.
- Git identity used in this repo: `8088-Braxdev <braxtonbruzzzy@gmail.com>`.

### Useful files

| File | Purpose |
| --- | --- |
| `index.html` | Landing page, auth modal, Turnstile logic, hero preview cards. |
| `devshowcase-gallery.html` | Gallery, project modal, reactions, comments and replies, Live button. |
| `devshowcase-dashboard.html` | Dashboard, project dialogs, delete-account dialog, activity panel. |
| `devshowcase-profile-template.html` | Public profile and share-link modal. |
| `devshowcase-developers.html` | Developer directory. |
| `devshowcase-help.html` | Help, FAQ, support chat. |
| `devshowcase-legal.html` | Legal pages. |
| `api/` | Vercel serverless functions. |
| `supabase/migrations/` | Database security, rate limits, activity/replies SQL. |
| `supabase/functions/delete-account/index.ts` | Account deletion Edge Function. |
| `vercel.json` | Rewrites, CSP, and security headers. |
| `assets/css/icons.css` | Self-hosted icon subset; add rules here for any new `fa-*` icon. |
| `README.md` | Setup, env vars, checklist, smoke tests. |
