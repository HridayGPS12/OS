import { createHash, randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createSession, currentUser, endSession, hashPassword, newId, verifyPassword } from "@/lib/auth";
import { db } from "@/lib/db";
import { consumeAuthRateLimit } from "@/lib/auth-rate-limit";
import { emailDeliveryReady, sendVerificationEmail, verificationUrl } from "@/lib/verification-email";
import { emailVerificationRequired } from "@/lib/auth-settings";
import { isAdmin, quotaSnapshot } from "@/lib/usage";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ user: null });
  return NextResponse.json({ user, quota: await quotaSnapshot(user.id), isAdmin: isAdmin(user.email) });
}

export async function POST(request: NextRequest) {
  try {
    const { action, name, email, password } = await request.json();
    const safeEmail = String(email ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(safeEmail) || String(password ?? "").length < 8) {
      return NextResponse.json({ error: "Enter a valid email and a password with at least 8 characters." }, { status: 400 });
    }
    if (action === "signup") {
      if (!await consumeAuthRateLimit(request, "signup", Number(process.env.MAX_SIGNUPS_PER_HOUR_PER_IP || 50), 60 * 60 * 1000)) {
        return NextResponse.json({ error: "Too many account requests from this network. Please try again later." }, { status: 429 });
      }
      const requireEmailVerification = emailVerificationRequired();
      if (requireEmailVerification && !emailDeliveryReady()) return NextResponse.json({ error: "Email verification isn’t configured. Set Resend (RESEND_API_KEY) or SMTP (SMTP_HOST, SMTP_USER and SMTP_PASS), plus EMAIL_FROM and APP_URL, on the server." }, { status: 503 });
      const safeName = String(name ?? "").trim().slice(0, 60);
      if (safeName.length < 2) return NextResponse.json({ error: "Add your name to create an account." }, { status: 400 });
      const database = db();
      const existing = await database.query<{ id: string }>("SELECT id FROM users WHERE email=?", [safeEmail]);
      if (existing.rows[0]) return NextResponse.json({ error: "An account with this email already exists. Sign in instead." }, { status: 409 });
      const id = newId();
      const passwordHash = await hashPassword(password);
      const token = requireEmailVerification ? randomBytes(32).toString("base64url") : "";
      await database.transaction(async (transaction) => {
        await transaction.query("INSERT INTO users(id,name,email,password_hash) VALUES(?,?,?,?)", [id, safeName, safeEmail, passwordHash]);
        if (requireEmailVerification) await transaction.query("INSERT INTO email_verification_tokens(id,user_id,token_hash,expires_at) VALUES(?,?,?,?)",
          [newId(), id, createHash("sha256").update(token).digest("hex"), Date.now() + 24 * 60 * 60 * 1000]);
      });
      if (!requireEmailVerification) {
        await createSession(id);
        return NextResponse.json({ user: { id, name: safeName, email: safeEmail }, quota: await quotaSnapshot(id), isAdmin: isAdmin(safeEmail) });
      }
      const url = verificationUrl(new URL(request.url).origin, token);
      try {
        const delivery = await sendVerificationEmail({ to: safeEmail, name: safeName, url });
        return NextResponse.json({ verificationRequired: true, email: safeEmail, message: "Check your email for a verification link. It expires in 24 hours.", ...(delivery.developmentUrl ? { developmentUrl: delivery.developmentUrl } : {}) });
      } catch {
        return NextResponse.json({ error: "Your account was created, but the verification email could not be sent. Use resend verification after checking the email settings." }, { status: 502 });
      }
    }
    if (action === "login") {
      if (!await consumeAuthRateLimit(request, "login", Number(process.env.MAX_LOGIN_ATTEMPTS_PER_IP || 60), 15 * 60 * 1000)) {
        return NextResponse.json({ error: "Too many sign-in attempts. Please wait before trying again." }, { status: 429 });
      }
      const result = await db().query<{ id: string; name: string; email: string; password_hash: string; email_verified_at: string | null }>(
        "SELECT id,name,email,password_hash,email_verified_at FROM users WHERE email=?", [safeEmail]);
      const record = result.rows[0];
      if (!record || !(await verifyPassword(password, record.password_hash))) {
        return NextResponse.json({ error: "Email or password is incorrect." }, { status: 401 });
      }
      if (emailVerificationRequired() && !record.email_verified_at) return NextResponse.json({ error: "Verify your email before signing in. You can request a fresh link below.", code: "EMAIL_NOT_VERIFIED", email: record.email }, { status: 403 });
      await createSession(record.id);
      return NextResponse.json({ user: { id: record.id, name: record.name, email: record.email }, quota: await quotaSnapshot(record.id), isAdmin: isAdmin(record.email) });
    }
    return NextResponse.json({ error: "Choose sign in or create account." }, { status: 400 });
  } catch {
    return NextResponse.json({ error: "We couldn’t complete that request. Try again." }, { status: 500 });
  }
}

export async function DELETE() {
  await endSession();
  return NextResponse.json({ ok: true });
}

