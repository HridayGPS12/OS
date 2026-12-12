import { createHash, randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createSession, newId } from "@/lib/auth";
import { db } from "@/lib/db";
import { consumeAuthRateLimit } from "@/lib/auth-rate-limit";
import { emailDeliveryReady, sendVerificationEmail, verificationUrl } from "@/lib/verification-email";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token") || "";
  const invalid = NextResponse.redirect(new URL("/?verification=invalid", request.url));
  invalid.headers.set("Referrer-Policy", "no-referrer");
  invalid.headers.set("Cache-Control", "no-store");
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return invalid;
  const database = db();
  const tokenHash = createHash("sha256").update(token).digest("hex");
  database.exec("BEGIN IMMEDIATE");
  let user: { id: string } | undefined;
  try {
    const record = database.prepare(`SELECT user_id FROM email_verification_tokens
      WHERE token_hash=? AND used_at IS NULL AND expires_at>?`).get(tokenHash, Date.now()) as { user_id: string } | undefined;
    if (!record) { database.exec("ROLLBACK"); return invalid; }
    user = { id: record.user_id };
    database.prepare("UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=?").run(record.user_id);
    database.prepare("UPDATE email_verification_tokens SET used_at=CURRENT_TIMESTAMP WHERE user_id=? AND used_at IS NULL").run(record.user_id);
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
  if (!user) return invalid;
  await createSession(user.id);
  const response = NextResponse.redirect(new URL("/?verified=1", request.url));
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function POST(request: NextRequest) {
  try {
    const { email } = await request.json();
    const safeEmail = String(email ?? "").trim().toLowerCase();
    const accepted = () => NextResponse.json({ message: "If the account needs verification, a fresh link will be sent." });
    if (!consumeAuthRateLimit(request, "verification-resend", Number(process.env.MAX_VERIFICATION_RESENDS_PER_HOUR_PER_IP || 10), 60 * 60 * 1000)) {
      return NextResponse.json({ message: "If the account needs verification, a fresh link will be sent." }, { status: 429 });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(safeEmail) || !emailDeliveryReady()) return accepted();
    const database = db();
    const user = database.prepare("SELECT id,name,email,email_verified_at FROM users WHERE email=?").get(safeEmail) as
      { id: string; name: string; email: string; email_verified_at: string | null } | undefined;
    if (!user || user.email_verified_at) return accepted();
    const recent = database.prepare(`SELECT count(*) AS n, max(created_at) AS latest FROM email_verification_tokens
      WHERE user_id=? AND created_at >= datetime('now','-1 hour')`).get(user.id) as { n: number; latest: string | null };
    if (recent.n >= 3 || (recent.latest && Date.now() - Date.parse(`${recent.latest.replace(" ", "T")}Z`) < 60_000)) return accepted();
    const token = randomBytes(32).toString("base64url");
    database.prepare("UPDATE email_verification_tokens SET used_at=CURRENT_TIMESTAMP WHERE user_id=? AND used_at IS NULL").run(user.id);
    database.prepare("INSERT INTO email_verification_tokens(id,user_id,token_hash,expires_at) VALUES(?,?,?,?)")
      .run(newId(), user.id, createHash("sha256").update(token).digest("hex"), Date.now() + 24 * 60 * 60 * 1000);
    const result = await sendVerificationEmail({ to: user.email, name: user.name, url: verificationUrl(new URL(request.url).origin, token) });
    return NextResponse.json({ message: "If the account needs verification, a fresh link will be sent.", ...(result.developmentUrl ? { developmentUrl: result.developmentUrl } : {}) });
  } catch {
    return NextResponse.json({ message: "If the account needs verification, a fresh link will be sent." });
  }
}
