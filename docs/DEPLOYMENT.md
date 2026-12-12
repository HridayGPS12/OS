# Deploying AI Student OS

The repository contains a Next.js server application, not a static export. For a multi-student deployment, use Vercel with Supabase Postgres. The application uses SQLite only when developing locally; DATABASE_URL is mandatory in production. Each private data query runs inside a transaction with the authenticated user's Supabase RLS identity set for that transaction.

## 1. Create the Supabase database

1. Create a Supabase project and keep its database password private.
2. In **SQL Editor**, run supabase/migrations/0001_student_os.sql, then supabase/migrations/0002_runtime_auth.sql, in that order.
3. In the Supabase **Connect** panel, select the **Transaction pooler** connection string. Use that complete URI as DATABASE_URL; the app's Postgres.js client uses a one-connection pool, disables prepared statements, and requires SSL for Vercel compatibility.
4. Keep the database URI in Vercel's encrypted environment settings. Do not use it in browser code, commit it, or paste it into chat.

The current release uses Student OS's own email-verification accounts stored in Postgres. The runtime migration adds the corresponding users, sessions, tasks, AI usage, saved library, rate-limit, and per-user AI limit tables. Row Level Security is enabled for private student data. Auth/session and admin operations use the private server connection; ordinary student queries switch to the authenticated role and bind auth.uid() to the validated server-side session.

## 2. Set up verification email

Resend is already connected in the server code. Before enabling public sign-up:

1. In Resend, add a domain that you own and publish the DNS records Resend provides.
2. Wait for the domain to show as verified.
3. Use a sender on that verified domain, for example AI Student OS <verify@your-domain>.
4. Add these Vercel environment variables:
   - RESEND_API_KEY: create a restricted sending key in Resend.
   - EMAIL_FROM: the verified sender above.
   - APP_URL: the deployed HTTPS URL, without a trailing slash.

The signup endpoint rejects new production accounts if these settings are missing. The Resend test sender is not suitable for student sign-ups; it is limited to testing with the account owner's own email. A verified sending domain is required to deliver verification links to other students.

## 3. Set up Gemini (optional)

1. Create a Gemini API key in [Google AI Studio](https://aistudio.google.com/apikey).
2. In Vercel, add GEMINI_API_KEY as a server environment variable. Add GEMINI_MODEL=gemini-3.5-flash-lite if you want to pin the current default.
3. Never use a NEXT_PUBLIC_ prefix or put the key in GitHub.

Gemini's free tier may use submitted prompts and files to improve Google's products. Review the current [Gemini API terms and pricing](https://ai.google.dev/gemini-api/docs/pricing) before allowing students to upload school material. Use a paid tier if you need its no-training data terms. Free model availability and quotas can change.

## 4. Deploy from GitHub to Vercel

1. In Vercel, import HridayGPS12/OS from GitHub and select the repository root.
2. Add DATABASE_URL, APP_URL, RESEND_API_KEY, EMAIL_FROM, and optionally GEMINI_API_KEY in **Project Settings → Environment Variables**. Set production variables; use a separate Supabase database for preview deployments if you enable previews.
3. Set ADMIN_EMAILS to your verified admin address. Keep the provided daily/monthly caps or reduce them before opening sign-up.
4. Deploy. Copy the production .vercel.app address into APP_URL, redeploy, then create a test account and confirm the Resend delivery event and verification link.

Apply the Supabase migrations before the first deploy. A Vercel preview has its own environment settings; it must have a database and mail configuration before signup will work. Do not use GitHub Pages: it cannot run this app's request-time authentication, database, and AI routes.

## 5. Production limits

This release persists the current account, task, private note, AI usage, and per-student limit features in Supabase. Existing local SQLite accounts are not copied automatically; new production users sign up on the deployed site.

The broader master brief is still in progress: Supabase Auth and Storage are not used, uploaded PDFs/images are passed to AI for that request and are not stored, and OCR, embeddings-based Ask My Notes, exams, analytics, community, and admin cost dashboards are not active. Do not advertise those modules as complete.

Before public use by minors, configure privacy/consent notices, restrict email signup abuse, and review the AI provider's handling of uploaded files. Per-account allowances and shared request caps limit app usage, but they are not a guarantee of zero upstream charges.