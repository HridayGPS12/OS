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
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const user = await db().transaction(async (database) => {
    const result = await database.query<{ user_id: string }>(`SELECT user_id FROM email_verification_tokens
      WHERE token_hash=? AND used_at IS NULL AND expires_at>?`, [tokenHash, Date.now()]);
    const record = result.rows[0];
    if (!record) return null;
    await database.query("UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=?", [record.user_id]);
    await database.query("UPDATE email_verification_tokens SET used_at=CURRENT_TIMESTAMP WHERE user_id=? AND used_at IS NULL", [record.user_id]);
    return { id: record.user_id };
  });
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
    if (!await consumeAuthRateLimit(request, "verification-resend", Number(process.env.MAX_VERIFICATION_RESENDS_PER_HOUR_PER_IP || 10), 60 * 60 * 1000)) {
      return NextResponse.json({ message: "If the account needs verification, a fresh link will be sent." }, { status: 429 });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(safeEmail) || !emailDeliveryReady()) return accepted();
    const reserved = await db().transaction(async (transaction) => {
      const userResult = await transaction.query<{ id: string; name: string; email: string; email_verified_at: string | null }>(
        "SELECT id,name,email,email_verified_at FROM users WHERE email=?", [safeEmail]);
      const user = userResult.rows[0];
      if (!user || user.email_verified_at) return null;
      if (process.env.DATABASE_URL || process.env.POSTGRES_URL) {
        await transaction.query("SELECT pg_advisory_xact_lock(hashtext(?),hashtext(?))", [user.id, "verification-resend"]);
      }
      const recentResult = await transaction.query<{ n: number | string; latest: string | Date | null }>(`SELECT count(*) AS n, max(created_at) AS latest FROM email_verification_tokens
        WHERE user_id=? AND created_at >= datetime('now','-1 hour')`, [user.id]);
      const recent = recentResult.rows[0] || { n: 0, latest: null };
      const latestTime = recent.latest instanceof Date ? recent.latest.getTime() : recent.latest ? Date.parse(`${recent.latest.replace(" ", "T")}Z`) : 0;
      if (Number(recent.n) >= 3 || (latestTime && Date.now() - latestTime < 60_000)) return null;
      const token = randomBytes(32).toString("base64url");
      await transaction.query("UPDATE email_verification_tokens SET used_at=CURRENT_TIMESTAMP WHERE user_id=? AND used_at IS NULL", [user.id]);
      await transaction.query("INSERT INTO email_verification_tokens(id,user_id,token_hash,expires_at) VALUES(?,?,?,?)",
        [newId(), user.id, createHash("sha256").update(token).digest("hex"), Date.now() + 24 * 60 * 60 * 1000]);
      return { user, token };
    });
    if (!reserved) return accepted();
    const result = await sendVerificationEmail({ to: reserved.user.email, name: reserved.user.name, url: verificationUrl(new URL(request.url).origin, reserved.token) });
    return NextResponse.json({ message: "If the account needs verification, a fresh link will be sent.", ...(result.developmentUrl ? { developmentUrl: result.developmentUrl } : {}) });
  } catch {
    return NextResponse.json({ message: "If the account needs verification, a fresh link will be sent." });
  }
}
