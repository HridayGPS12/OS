# Deploying AI Student OS

The repository contains a Next.js server application, not a static export. For a multi-student deployment, use Vercel with Supabase Postgres. The application uses SQLite only when developing locally; DATABASE_URL is mandatory in production. Each private data query runs inside a transaction with the authenticated user's Supabase RLS identity set for that transaction.

## 1. Create the Supabase database

1. Create a Supabase project and keep its database password private.
2. In **SQL Editor**, run supabase/migrations/0001_student_os.sql, then supabase/migrations/0002_runtime_auth.sql, in that order.
3. In the Supabase **Connect** panel, select the **Transaction pooler** connection string. Use that complete URI as DATABASE_URL; the app's Postgres.js client uses a one-connection pool, disables prepared statements, and requires SSL for Vercel compatibility.
4. Keep the database URI in Vercel's encrypted environment settings. Do not use it in browser code, commit it, or paste it into chat.

The current release uses Student OS's own email-verification accounts stored in Postgres. The runtime migration adds the corresponding users, sessions, tasks, AI usage, saved library, rate-limit, and per-user AI limit tables. Row Level Security is enabled for private student data. Auth/session and admin operations use the private server connection; ordinary student queries switch to the authenticated role and bind auth.uid() to the validated server-side session.

## 2. Set up verification email

The server supports Resend over HTTPS and SMTP over TLS. For a student launch, Resend with your own verified domain is the recommended option. Without a domain, a dedicated Gmail mailbox can send verification links for a small pilot:

**Resend (recommended):**

1. In Resend, add a domain that you own and publish the DNS records Resend provides.
2. Wait for the domain to show as verified.
3. Use a sender on that verified domain, for example `AI Student OS <verify@your-domain>`.
4. Add `EMAIL_PROVIDER=resend`, `RESEND_API_KEY` (a restricted sending key), `EMAIL_FROM`, and `APP_URL` (deployed HTTPS URL, no trailing slash) to Vercel.

**Gmail SMTP (small pilot without a domain):**

1. Use a dedicated Gmail account for the app, not your personal daily-use mailbox.
2. Turn on 2-Step Verification and create a Google App Password. Some school or managed Google accounts do not offer App Passwords; use Resend with a verified domain in that case.
3. Add `EMAIL_PROVIDER=smtp`, `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_SECURE=true`, `SMTP_USER` (the full Gmail address), `SMTP_PASS` (the App Password), `EMAIL_FROM` (the same Gmail sender), and `APP_URL` to Vercel.
4. Keep the App Password in Vercel's encrypted environment settings. Never commit it or paste it into chat. Signup awaits the SMTP send before returning.

Gmail SMTP is useful for a small pilot, but Google applies account sending and abuse limits. For a larger student launch, move to a domain verified in Resend. Vercel allows SMTP on ports 465 and 587, but not port 25.

The signup endpoint rejects new production accounts if the selected mail transport is missing or incomplete. Resend's test sender is not suitable for student sign-ups to other students; it is limited to testing. Resend delivery to students requires a verified sender domain.

For a closed pilot without email delivery, set `REQUIRE_EMAIL_VERIFICATION=false` in Vercel. New accounts will sign in immediately and remain marked unverified; accounts created during this bypass will need verification when you turn the requirement back on. Do not leave public signup open with this setting, because users do not have to prove control of the email address. Verification is required by default.

## 3. Set up Gemini (optional)

1. Create a Gemini API key in [Google AI Studio](https://aistudio.google.com/apikey).
2. In Vercel, add GEMINI_API_KEY as a server environment variable. Add GEMINI_MODEL=gemini-3.5-flash-lite if you want to pin the current default.
3. Never use a NEXT_PUBLIC_ prefix or put the key in GitHub.

Gemini's free tier may use submitted prompts and files to improve Google's products. Review the current [Gemini API terms and pricing](https://ai.google.dev/gemini-api/docs/pricing) before allowing students to upload school material. Use a paid tier if you need its no-training data terms. Free model availability and quotas can change.

## 4. Deploy from GitHub to Vercel

1. In Vercel, import HridayGPS12/OS from GitHub and select the repository root.
2. Add DATABASE_URL, APP_URL, the selected mail variables, `REQUIRE_EMAIL_VERIFICATION` (set to `false` only for a closed pilot), and optionally GEMINI_API_KEY in **Project Settings → Environment Variables**. Set production variables; use a separate Supabase database for preview deployments if you enable previews.
3. Set ADMIN_EMAILS to your verified admin address. Keep the provided daily/monthly caps or reduce them before opening sign-up.
4. Deploy. Copy the production .vercel.app address into APP_URL, redeploy, then create a test account and confirm the provider accepted the message and the verification link arrives.

Apply the Supabase migrations before the first deploy. A Vercel preview has its own environment settings; it must have a database and mail configuration before signup will work. Do not use GitHub Pages: it cannot run this app's request-time authentication, database, and AI routes.

## 5. Production limits

This release persists the current account, task, private note, AI usage, and per-student limit features in Supabase. Existing local SQLite accounts are not copied automatically; new production users sign up on the deployed site.

The broader master brief is still in progress: Supabase Auth and Storage are not used, uploaded PDFs/images are passed to AI for that request and are not stored, and OCR, embeddings-based Ask My Notes, exams, analytics, community, and admin cost dashboards are not active. Do not advertise those modules as complete.

Before public use by minors, configure privacy/consent notices, restrict email signup abuse, and review the AI provider's handling of uploaded files. Per-account allowances and shared request caps limit app usage, but they are not a guarantee of zero upstream charges.

