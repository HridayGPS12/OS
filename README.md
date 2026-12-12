# Student OS

One platform. Every student’s academic life.

Student OS is a responsive Next.js PWA with email-verified accounts, private task lists, a focus timer, flashcards, a personal library, data export/deletion, and a provider-selectable AI study workspace. In the AI workspace, students can attach a photo or PDF to generate questions, make revision notes, or ask for a step-by-step explanation. A backend route validates the upload and sends it to the selected configured provider; the browser never receives an API key. Local development uses SQLite; production can use Supabase Postgres with database-level row security.

## Run locally

Requirements: Node.js 22.13+ (Node 24 recommended) and pnpm 11. No external database is required for local development.

1. Copy `.env.example` to `.env.local`. For local development, leave `DATABASE_URL` blank to use SQLite.
2. Configure one or both server-side providers. Gemini keys are created in [Google AI Studio](https://aistudio.google.com/apikey). OpenRouter uses `OPENROUTER_API_KEY` and defaults to its `openrouter/free` model router. Without a provider key, the app still runs and AI actions stay unavailable.
3. Configure email verification for a public deployment. Recommended: verify a sender domain in [Resend](https://resend.com/), then set `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM`, and the public HTTPS `APP_URL`. For a small pilot without a domain, use a dedicated Gmail sender with SMTP: enable 2-Step Verification, create a Google App Password, and set `EMAIL_PROVIDER=smtp`, `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_SECURE=true`, `SMTP_USER`, `SMTP_PASS`, and `EMAIL_FROM` to that Gmail address. Keep the app password server-side. Gmail SMTP is a temporary pilot option with provider limits; use a verified Resend domain for a larger student launch. In local development, leaving email credentials blank shows a local-only verification link in the signup screen.
4. Set `ADMIN_EMAILS` to a comma-separated allowlist of administrator email addresses. Verify those accounts normally before the admin limit controls are available.
5. Run `pnpm install`, then `pnpm dev`.
6. Open `http://localhost:3000` and create a student account.

Locally, the backend stores account data in `data/student-os.sqlite`; in production, it uses the Supabase Postgres transaction pooler configured by `DATABASE_URL`. Passwords use Node’s scrypt password hashing; session tokens and one-time verification tokens are stored as hashes. Sessions are HTTP-only, same-site cookies. A new account receives no session and cannot use AI until its 24-hour verification link is redeemed. Postgres student queries run with RLS as the authenticated user. The local database file is ignored by Git.

## Image and PDF study flow

Open **AI Question Generator**, **AI Summarizer**, or **AI Personal Tutor**, choose the **Explain a page** action, then attach a PDF or JPG, PNG, WEBP, or GIF image (up to 15 MB). Type a specific request or leave it blank to use the selected tool’s default action. The server validates the MIME type, size and file signature. Gemini receives inline media; OpenRouter receives image input or a PDF with its Cloudflare AI PDF parser explicitly selected. Uploaded files are processed for that request and are not persisted by this local starter; generated answers can be saved in the private Document Library.

Provider calls are made from `src/lib/ai-providers.ts`; provider keys never go to browser code. Gemini uses Google’s server-side `generateContent` endpoint. OpenRouter uses its Responses API and can dynamically select a free model. Choose the provider for each request; the application does not silently fail over and send a student’s material elsewhere. Read the selected provider’s current data terms before enabling uploads. Model availability, free quotas, region eligibility, privacy terms and pricing can change. A provider’s “free” allowance is neither unlimited nor guaranteed. The app’s individual, monthly, provider and global request limits are extra safeguards; they do not track dollar-denominated spend or guarantee that a provider will not charge the operator. Use provider-side budget/rate controls and pause AI with `AI_DISABLED=true` if needed.

## Account AI limits and email verification

Defaults are `MAX_DAILY_AI_REQUESTS=20` and `MAX_MONTHLY_AI_REQUESTS=400` per student. The Profile and Settings page shows the signed-in student’s remaining daily/monthly allowance. Verified administrators listed in `ADMIN_EMAILS` can set a daily override (0–1000) and monthly override (0–100000) for an individual account. Leave a field blank in the admin form to inherit its server default; set zero to pause AI for that account. Each request reserves an allowance transactionally before provider dispatch, so concurrent requests cannot race around the cap. Failed provider attempts count toward the allowance. Provider caps and `MAX_GLOBAL_DAILY_AI_REQUESTS` protect the shared server capacity. Limits reset using UTC calendar boundaries.

Email verification is required by default. Set `REQUIRE_EMAIL_VERIFICATION=false` only for a closed pilot when mail is not configured; new accounts can then sign in immediately without proving email ownership. Accounts created during this bypass remain unverified and will need to verify after the requirement is turned back on. Keep public signup behind access controls while the bypass is enabled. When verification is on, links expire after 24 hours, are single-use, and are stored as hashes. Signup, sign-in attempts and verification resends have hashed client-IP window limits, and resends are also throttled per unverified account. Configure your reverse proxy to strip client-supplied forwarding headers and set trusted `X-Real-IP` or `X-Forwarded-For` values; otherwise IP throttling can be spoofed. Tune these thresholds for school networks where many students share one IP. Email verification and IP limits deter casual abuse but cannot stop someone who controls many working email addresses; before public onboarding at scale, add a CAPTCHA/abuse service and monitor email-provider limits.

## Current scope

Implemented in this local starter:

- Responsive desktop/mobile workspace, dark and light themes, sidebar and mobile navigation.
- Installable PWA manifest, app icon, and a small service worker cache for the app shell. API/AI routes are never cached.
- Local account registration/sign-in, hashed one-time email verification, scrypt password hashes, sign-out, data export, and account deletion. SQLite is used locally; Supabase Postgres is supported for production.
- Create, complete and delete dated priority tasks. Planner and task list share the same saved data.
- Pomodoro-style focus and break timer, with focus history kept on the current device.
- Manual flashcards with a simple expanding review interval, kept on the current device.
- Gemini and OpenRouter study actions for image/PDF tutor and explain, summary, question practice, note Q&A and doubt solving.
- Daily/monthly per-account allowances, administrator overrides, per-provider and global daily request caps, token logging, and emergency disable setting.
- Save and delete AI notes in the private library.

This is a real, runnable release, not the full scope in the master brief. The production runtime uses Supabase Postgres and RLS for accounts, tasks, saved notes, AI usage, and account-specific limits. Supabase Auth and Storage are not used. OCR/PyMuPDF background ingestion, embeddings/vector search across previously uploaded documents, multiple-document Ask My Notes, aggregate AI cost/provider health dashboard, exam attempt grading, chapter-level syllabus progress, cross-device flashcards/focus history, push reminders, and student groups/moderation are not active. Some navigation entries identify those modules and explain the current status rather than inventing data or claiming they are active.

## Configuration

Environment variables are read only by the server. `MAX_DAILY_AI_REQUESTS` (default 20), `MAX_MONTHLY_AI_REQUESTS` (default 400), `MAX_DAILY_GEMINI_REQUESTS` (default 100), `MAX_DAILY_OPENROUTER_REQUESTS` (default 45), `MAX_GLOBAL_DAILY_AI_REQUESTS` (default 500), and `AI_DISABLED` can be configured in `.env.local`. Provider caps should be set below the current upstream limits for the exact account, model and project. Request allowances reset on UTC calendar boundaries. Failed provider attempts count against the allowance so concurrent requests cannot bypass the cap.

For a Vercel deployment, configure Supabase Postgres' transaction-pooler URI as `DATABASE_URL`, apply both migrations in order, and keep all provider and mail keys in server-only Vercel environment variables. The app uses the shared Postgres database for multi-instance data and request limits, with per-user RLS for student records. A shared request cap is not a dollar-denominated cost budget; also set provider-side spend and rate controls.

## Routes

| Method | Path | Purpose |
| --- | --- | --- |
| `GET`, `POST`, `DELETE` | `/api/auth` | Check session, sign in/register, sign out |
| `GET`, `POST` | `/api/auth/verify` | Redeem or resend a one-time email verification link |
| `GET`, `POST`, `PATCH`, `DELETE` | `/api/tasks` | User-owned tasks |
| `GET`, `POST` | `/api/ai` | Discover configured providers and send a validated text, image or PDF request |
| `GET`, `PUT` | `/api/admin/limits` | Admin-only account search and individual AI limit management |
| `GET`, `POST`, `DELETE` | `/api/library` | Private saved AI notes |
| `GET`, `DELETE` | `/api/export` | Export data or delete the current account |

Request and response formats are documented in [`docs/API.md`](docs/API.md).

## Verification

Run `pnpm build`, `pnpm lint`, and `pnpm test`. The API suite starts the built Next.js server against temporary SQLite and local mock email/AI endpoints. It covers email verification, single-use tokens, sign-in, task and saved-note workflows, cross-user isolation, provider routing for image/PDF uploads, provider selection without exposing keys, admin-only per-account limits, quota enforcement, and account deletion. It does not make an external AI request. Add a real server-side provider key and verify one study generation manually with a non-sensitive sample.

## Database and future Supabase setup

Apply `supabase/migrations/0001_student_os.sql` and `supabase/migrations/0002_runtime_auth.sql` in that order in the Supabase SQL Editor before deploying. The second migration creates the production tables for the current app and enables owner-only RLS. The connection string must come from Supabase's transaction pooler and be stored as the server-only `DATABASE_URL` in Vercel. Setup steps are in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). The app keeps its own verified account flow; it does not use Supabase Auth or Storage.

## PWA and offline behaviour

Install through the browser’s install control (or **Add to Home Screen** on supported mobile browsers). The service worker may cache the app shell and static Next.js assets. It deliberately bypasses API routes; AI requests require an internet connection. Flashcards and focus totals live in browser storage on the current device; do not rely on that browser storage as a backup.

## Local deployment

For local use, run `pnpm build`, then `pnpm start`; leave `DATABASE_URL` empty to use SQLite. For Vercel, configure Supabase Postgres as described in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). Do not deploy this app to a static host such as GitHub Pages: sign-up, sessions, AI, tasks, and library routes require a running Node server.

## Operational notes

- Gemini-generated educational content can be inaccurate; review answers before relying on them.
- Do not upload sensitive personal or school data unless you are comfortable with the configured provider’s current data handling terms.
- This starter is intended for local evaluation. Before serving younger students or deploying publicly, add the appropriate privacy review, regional consent requirements, robust abuse protection, and managed production infrastructure.

