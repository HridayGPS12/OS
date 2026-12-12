import { createHash, randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createSession, currentUser, endSession, hashPassword, newId, verifyPassword } from "@/lib/auth";
import { db } from "@/lib/db";
import { consumeAuthRateLimit } from "@/lib/auth-rate-limit";
import { emailDeliveryReady, sendVerificationEmail, verificationUrl } from "@/lib/verification-email";
import { isAdmin, quotaSnapshot } from "@/lib/usage";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ user: null });
  return NextResponse.json({ user, quota: quotaSnapshot(user.id), isAdmin: isAdmin(user.email) });
}

export async function POST(request: NextRequest) {
  try {
    const { action, name, email, password } = await request.json();
    const safeEmail = String(email ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(safeEmail) || String(password ?? "").length < 8) {
      return NextResponse.json({ error: "Enter a valid email and a password with at least 8 characters." }, { status: 400 });
    }
    const database = db();
    if (action === "signup") {
      if (!consumeAuthRateLimit(request, "signup", Number(process.env.MAX_SIGNUPS_PER_HOUR_PER_IP || 50), 60 * 60 * 1000)) {
        return NextResponse.json({ error: "Too many account requests from this network. Please try again later." }, { status: 429 });
      }
      if (!emailDeliveryReady()) return NextResponse.json({ error: "Email verification isn’t configured. Set RESEND_API_KEY, EMAIL_FROM and APP_URL on the server first." }, { status: 503 });
      const safeName = String(name ?? "").trim().slice(0, 60);
      if (safeName.length < 2) return NextResponse.json({ error: "Add your name to create an account." }, { status: 400 });
      const existing = database.prepare("SELECT id FROM users WHERE email=?").get(safeEmail) as { id: string } | undefined;
      if (existing) return NextResponse.json({ verificationRequired: true, email: safeEmail, message: "If this address can be registered, a verification email will be sent." });
      const id = newId();
      database.prepare("INSERT INTO users(id,name,email,password_hash) VALUES(?,?,?,?)")
        .run(id, safeName, safeEmail, await hashPassword(password));
      const token = randomBytes(32).toString("base64url");
      database.prepare("INSERT INTO email_verification_tokens(id,user_id,token_hash,expires_at) VALUES(?,?,?,?)")
        .run(newId(), id, createHash("sha256").update(token).digest("hex"), Date.now() + 24 * 60 * 60 * 1000);
      const url = verificationUrl(new URL(request.url).origin, token);
      try {
        const delivery = await sendVerificationEmail({ to: safeEmail, name: safeName, url });
        return NextResponse.json({ verificationRequired: true, email: safeEmail, message: "Check your email for a verification link. It expires in 24 hours.", ...(delivery.developmentUrl ? { developmentUrl: delivery.developmentUrl } : {}) });
      } catch {
        return NextResponse.json({ error: "Your account was created, but the verification email could not be sent. Use resend verification after checking the email settings." }, { status: 502 });
      }
    }
    if (action === "login") {
      if (!consumeAuthRateLimit(request, "login", Number(process.env.MAX_LOGIN_ATTEMPTS_PER_IP || 60), 15 * 60 * 1000)) {
        return NextResponse.json({ error: "Too many sign-in attempts. Please wait before trying again." }, { status: 429 });
      }
      const record = database.prepare("SELECT id,name,email,password_hash,email_verified_at FROM users WHERE email=?").get(safeEmail) as
        { id: string; name: string; email: string; password_hash: string; email_verified_at: string | null } | undefined;
      if (!record || !(await verifyPassword(password, record.password_hash))) {
        return NextResponse.json({ error: "Email or password is incorrect." }, { status: 401 });
      }
      if (!record.email_verified_at) return NextResponse.json({ error: "Verify your email before signing in. You can request a fresh link below.", code: "EMAIL_NOT_VERIFIED", email: record.email }, { status: 403 });
      await createSession(record.id);
      return NextResponse.json({ user: { id: record.id, name: record.name, email: record.email }, quota: quotaSnapshot(record.id), isAdmin: isAdmin(record.email) });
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
