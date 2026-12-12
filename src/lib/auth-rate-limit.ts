import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";

export async function consumeAuthRateLimit(request: NextRequest, action: string, maximum: number, windowMs: number) {
  const trustedIp = request.headers.get("x-real-ip")?.trim();
  const forwardedIp = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const address = trustedIp || forwardedIp || "local";
  const key = createHash("sha256").update(address).digest("hex");
  const now = Date.now();
  return db().transaction(async (database) => {
    if (process.env.DATABASE_URL || process.env.POSTGRES_URL) {
      await database.query("SELECT pg_advisory_xact_lock(hashtext(?),hashtext(?))", [key, action]);
    }
    await database.query("DELETE FROM auth_rate_limits WHERE window_started<?", [now - 24 * 60 * 60 * 1000]);
    const result = await database.query<{ attempts: number; window_started: number | string }>("SELECT attempts,window_started FROM auth_rate_limits WHERE identifier_hash=? AND action=?", [key, action]);
    const current = result.rows[0];
    if (!current || now - Number(current.window_started) >= windowMs) {
      await database.query(`INSERT INTO auth_rate_limits(identifier_hash,action,attempts,window_started) VALUES(?,?,1,?)
        ON CONFLICT(identifier_hash,action) DO UPDATE SET attempts=1,window_started=excluded.window_started`, [key, action, now]);
      return true;
    }
    if (current.attempts >= maximum) {
      return false;
    }
    await database.query("UPDATE auth_rate_limits SET attempts=attempts+1 WHERE identifier_hash=? AND action=?", [key, action]);
    return true;
  });
}
