import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";

export function consumeAuthRateLimit(request: NextRequest, action: string, maximum: number, windowMs: number) {
  const trustedIp = request.headers.get("x-real-ip")?.trim();
  const forwardedIp = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const address = trustedIp || forwardedIp || "local";
  const key = createHash("sha256").update(address).digest("hex");
  const database = db();
  const now = Date.now();
  database.exec("BEGIN IMMEDIATE");
  try {
    database.prepare("DELETE FROM auth_rate_limits WHERE window_started<?").run(now - 24 * 60 * 60 * 1000);
    const current = database.prepare("SELECT attempts,window_started FROM auth_rate_limits WHERE identifier_hash=? AND action=?")
      .get(key, action) as { attempts: number; window_started: number } | undefined;
    if (!current || now - current.window_started >= windowMs) {
      database.prepare(`INSERT INTO auth_rate_limits(identifier_hash,action,attempts,window_started) VALUES(?,?,1,?)
        ON CONFLICT(identifier_hash,action) DO UPDATE SET attempts=1,window_started=excluded.window_started`).run(key, action, now);
      database.exec("COMMIT");
      return true;
    }
    if (current.attempts >= maximum) {
      database.exec("ROLLBACK");
      return false;
    }
    database.prepare("UPDATE auth_rate_limits SET attempts=attempts+1 WHERE identifier_hash=? AND action=?").run(key, action);
    database.exec("COMMIT");
    return true;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}
