# Student OS API

All API routes live under `/api`. Authenticated routes read the HTTP-only `student_os_session` cookie. Request bodies are sent over HTTPS in production. Error responses have the form `{ "error": "…" }`.

## Authentication

### `POST /api/auth`

Create an account with `{ "action": "signup", "name": "…", "email": "…", "password": "…" }`, or sign in with `{ "action": "login", "email": "…", "password": "…" }`. Passwords must be at least 8 characters. Signup returns `{ "verificationRequired": true, "email", "message" }` and does not set a session cookie. In local development without a Resend key, the response includes a local-only `developmentUrl`. Production signup requires `RESEND_API_KEY`, an `EMAIL_FROM` sender on a verified Resend domain, and the public HTTPS `APP_URL` on the server. After email verification, login sets an HTTP-only session cookie. An unverified login returns `403` with code `EMAIL_NOT_VERIFIED`.

Signup, login and verification resends are throttled by hashed client-IP windows. Production reverse proxies must strip user-supplied forwarding headers and set trusted client IP headers. Tune environment limits for shared school networks.

### `GET /api/auth`

Returns `{ "user": null }` when signed out, or `{ "user", "quota", "isAdmin" }` for the current account. `quota` contains daily/monthly used, limit and remaining values. Admin status comes from the server-only `ADMIN_EMAILS` allowlist.

### `DELETE /api/auth`

Ends the current session and deletes its cookie.

### `GET /api/auth/verify?token=…`

Consumes a single-use token with a 24-hour expiry, marks the account verified, creates a session, and redirects to `/?verified=1`. Invalid/expired tokens redirect to `/?verification=invalid`.

### `POST /api/auth/verify`

Resend with `{ "email": "…" }`. The response is intentionally generic to avoid exposing whether an address is registered. Requests are throttled per account. In development without Resend, a local-only `developmentUrl` is returned.

## Tasks

### `GET /api/tasks`

Lists the current user's tasks ordered by completion and due date.

### `POST /api/tasks`

Creates a task with `{ "title": "…", "subject": "Biology", "dueDate": "2026-12-20", "priority": "High" }`. `subject`, `dueDate` and `priority` are optional; priority is `Low`, `Medium` or `High`.

### `PATCH /api/tasks`

Updates task completion with `{ "id": "…", "completed": true }`. A task owned by another user returns `404`.

### `DELETE /api/tasks?id=…`

Deletes one task only when the current user owns it.

## AI study actions

### `POST /api/ai`

Send `multipart/form-data` with:

- `feature`: `tutor`, `explain`, `summarize`, `questions`, `notes`, or `doubt`.
- `provider`: `gemini` or `openrouter`, and must be present in the authenticated `GET /api/ai` provider list.
- `prompt`: optional student request, up to 12,000 characters.
- `file`: optional single PDF/JPG/PNG/WEBP/GIF, up to 15 MB. MIME type and basic file signature are checked.

The request requires at least a prompt or file. A server-side key for the explicitly selected provider is required. On success the response is `{ "answer", "provider", "remaining", "limit", "monthlyRemaining", "monthlyLimit", "model" }`. The file is sent to that provider for this request and is not persisted. OpenRouter PDF requests explicitly select its Cloudflare AI file parser. Output notes can be saved through `/api/library`.

### `GET /api/ai`

Returns the configured provider IDs, public display names, models and upload support, plus the current account's quota snapshot. Secret keys are never returned. A provider's model router may change the underlying model.

Possible status codes include `400` for missing or invalid input, `401` for sign-in required, `413` for oversized uploads, `415` for unsupported/mismatched files, `429` for exhausted user/shared limits, `502` for provider errors, `503` for missing credentials or paused AI, and `504` for a timeout.

Daily per-user, monthly per-user, per-provider daily and global daily request allowances are reserved transactionally before provider dispatch so parallel requests cannot race past these caps. Account overrides take precedence over server defaults. Failed requests count toward request limits. Input/output tokens and provider/model metadata are recorded for successful generations. Request caps do not calculate currency costs or guarantee upstream free usage.

## Administrator account limits

`GET /api/admin/limits?q=…&limit=100` returns at most 200 account records with verification status, AI request usage and effective limits. `PUT /api/admin/limits` accepts `{ "userId": "…", "dailyLimit": 20, "monthlyLimit": 400 }`. Use `null` for a field to inherit its server default; zero blocks AI for that student. Only a verified account whose email appears in server `ADMIN_EMAILS` can use these routes.

## Document library

### `GET /api/library`

Lists the current user's saved generated notes.

### `POST /api/library`

Saves generated text with `{ "title": "…", "kind": "summarize", "content": "…" }`. Content is limited to 50,000 characters.

### `DELETE /api/library?id=…`

Deletes one library note only when owned by the current user.

## Data export and account deletion

### `GET /api/export`

Downloads a JSON export containing the current user's profile, tasks, saved notes and AI usage rows.

### `DELETE /api/export`

Deletes the current user's account and all rows that reference that user. The request requires an authenticated session.
