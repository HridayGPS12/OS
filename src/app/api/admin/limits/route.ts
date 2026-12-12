import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { envLimit, isAdmin } from "@/lib/usage";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const admin = await currentUser();
  if (!admin || !isAdmin(admin.email)) return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  const q = request.nextUrl.searchParams.get("q")?.trim().slice(0, 100) || "";
  const limit = Math.min(200, Math.max(1, Number(request.nextUrl.searchParams.get("limit") || 100)));
  const userResult = await db().query<{ id: string; name: string; email: string; email_verified_at: string | Date | null; created_at: string | Date;
    daily_override: number | null; monthly_override: number | null; daily_used: number | string; monthly_used: number | string }>(`SELECT u.id,u.name,u.email,u.email_verified_at,u.created_at,
    l.daily_limit AS daily_override,l.monthly_limit AS monthly_override,
    (SELECT count(*) FROM ai_usage a WHERE a.user_id=u.id AND a.created_at>=date('now')) AS daily_used,
    (SELECT count(*) FROM ai_usage a WHERE a.user_id=u.id AND strftime('%Y-%m',a.created_at)=strftime('%Y-%m','now')) AS monthly_used
    FROM users u LEFT JOIN user_ai_limits l ON l.user_id=u.id
    WHERE (?='' OR lower(u.email) LIKE '%'||lower(?)||'%' OR lower(u.name) LIKE '%'||lower(?)||'%')
    ORDER BY u.created_at DESC LIMIT ?`, [q, q, q, limit]);
  return NextResponse.json({ users: userResult.rows.map((u) => ({
    id: u.id, name: u.name, email: u.email, verified: Boolean(u.email_verified_at), createdAt: u.created_at,
    dailyOverride: u.daily_override, monthlyOverride: u.monthly_override,
    dailyLimit: u.daily_override ?? envLimit("MAX_DAILY_AI_REQUESTS", 20, 1000),
    monthlyLimit: u.monthly_override ?? envLimit("MAX_MONTHLY_AI_REQUESTS", 400, 100000),
    dailyUsed: Number(u.daily_used), monthlyUsed: Number(u.monthly_used),
  })) });
}

export async function PUT(request: NextRequest) {
  const admin = await currentUser();
  if (!admin || !isAdmin(admin.email)) return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  try {
    const { userId, dailyLimit, monthlyLimit } = await request.json();
    const safeId = String(userId || "");
    const valid = (value: unknown, maximum: number) => value === null || (Number.isInteger(value) && Number(value) >= 0 && Number(value) <= maximum);
    if (!safeId || !valid(dailyLimit, 1000) || !valid(monthlyLimit, 100000)) {
      return NextResponse.json({ error: "Provide a user ID and valid limits. Use null to inherit the server defaults." }, { status: 400 });
    }
    const database = db();
    const account = await database.query("SELECT 1 FROM users WHERE id=?", [safeId]);
    if (!account.rows[0]) return NextResponse.json({ error: "Student account not found." }, { status: 404 });
    if (dailyLimit === null && monthlyLimit === null) {
      await database.query("DELETE FROM user_ai_limits WHERE user_id=?", [safeId]);
    } else {
      await database.query(`INSERT INTO user_ai_limits(user_id,daily_limit,monthly_limit,updated_at) VALUES(?,?,?,CURRENT_TIMESTAMP)
        ON CONFLICT(user_id) DO UPDATE SET daily_limit=excluded.daily_limit,monthly_limit=excluded.monthly_limit,updated_at=CURRENT_TIMESTAMP`,
        [safeId, dailyLimit, monthlyLimit]);
    }
    return NextResponse.json({ ok: true, savedAt: new Date().toISOString() });
  } catch {
    return NextResponse.json({ error: "Could not update the student AI limits." }, { status: 400 });
  }
}
