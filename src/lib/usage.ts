import { db } from "@/lib/db";
import { newId } from "@/lib/auth";

export type ProviderId = "gemini" | "openrouter";

export function envLimit(key: string, fallback: number, maximum: number) {
  const value = Number(process.env[key]);
  return Number.isInteger(value) && value >= 0 && value <= maximum ? value : fallback;
}

export function isAdmin(email: string) {
  const allowed = (process.env.ADMIN_EMAILS || "").split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
  return allowed.includes(email.toLowerCase());
}

export async function quotaSnapshot(userId: string) {
  const database = db(userId);
  const overrides = await database.query<{ daily_limit: number | null; monthly_limit: number | null }>(
    "SELECT daily_limit,monthly_limit FROM user_ai_limits WHERE user_id=?", [userId]);
  const dailyLimit = overrides.rows[0]?.daily_limit ?? envLimit("MAX_DAILY_AI_REQUESTS", 20, 1000);
  const monthlyLimit = overrides.rows[0]?.monthly_limit ?? envLimit("MAX_MONTHLY_AI_REQUESTS", 400, 100000);
  const counts = await database.query<{ daily: number | null; monthly: number | null }>(`SELECT
    sum(CASE WHEN created_at >= date('now') THEN 1 ELSE 0 END) AS daily,
    sum(CASE WHEN strftime('%Y-%m',created_at)=strftime('%Y-%m','now') THEN 1 ELSE 0 END) AS monthly
    FROM ai_usage WHERE user_id=?`, [userId]);
  const dailyUsed = Number(counts.rows[0]?.daily || 0);
  const monthlyUsed = Number(counts.rows[0]?.monthly || 0);
  return {
    dailyLimit, monthlyLimit, dailyUsed, monthlyUsed,
    dailyRemaining: Math.max(0, dailyLimit - dailyUsed),
    monthlyRemaining: Math.max(0, monthlyLimit - monthlyUsed),
  };
}

export async function reserveAIRequest({ userId, feature, provider, model }: {
  userId: string; feature: string; provider: ProviderId; model: string;
}) {
  const requestId = newId();
  const dailyLimitDefault = envLimit("MAX_DAILY_AI_REQUESTS", 20, 1000);
  const monthlyLimitDefault = envLimit("MAX_MONTHLY_AI_REQUESTS", 400, 100000);
  const globalLimit = envLimit("MAX_GLOBAL_DAILY_AI_REQUESTS", 500, 1000000);
  const providerLimit = provider === "gemini"
    ? envLimit("MAX_DAILY_GEMINI_REQUESTS", 100, 1000000)
    : envLimit("MAX_DAILY_OPENROUTER_REQUESTS", 45, 1000000);

  return db().transaction(async (database) => {
    if (process.env.DATABASE_URL || process.env.POSTGRES_URL) {
      await database.query("SELECT pg_advisory_xact_lock(726598041)");
    }
    const overrideResult = await database.query<{ daily_limit: number | null; monthly_limit: number | null }>(
      "SELECT daily_limit,monthly_limit FROM user_ai_limits WHERE user_id=?", [userId]);
    const dailyLimit = overrideResult.rows[0]?.daily_limit ?? dailyLimitDefault;
    const monthlyLimit = overrideResult.rows[0]?.monthly_limit ?? monthlyLimitDefault;
    const userResult = await database.query<{ daily: number | null; monthly: number | null }>(`SELECT
      sum(CASE WHEN created_at >= date('now') THEN 1 ELSE 0 END) AS daily,
      sum(CASE WHEN strftime('%Y-%m',created_at)=strftime('%Y-%m','now') THEN 1 ELSE 0 END) AS monthly
      FROM ai_usage WHERE user_id=?`, [userId]);
    const globalResult = await database.query<{ daily: number | null; provider_daily: number | null }>(`SELECT
      sum(CASE WHEN created_at >= date('now') THEN 1 ELSE 0 END) AS daily,
      sum(CASE WHEN provider=? AND created_at >= date('now') THEN 1 ELSE 0 END) AS provider_daily
      FROM ai_usage`, [provider]);
    const userCounts = userResult.rows[0] || { daily: 0, monthly: 0 };
    const globalCounts = globalResult.rows[0] || { daily: 0, provider_daily: 0 };
    const dailyUsed = Number(userCounts.daily || 0);
    const monthlyUsed = Number(userCounts.monthly || 0);
    const globalDailyUsed = Number(globalCounts.daily || 0);
    const providerDailyUsed = Number(globalCounts.provider_daily || 0);

    if (dailyUsed >= dailyLimit) return { ok: false as const, status: 429, error: "You’ve reached today’s AI limit. It resets at midnight UTC; saved materials and non-AI tools remain available." };
    if (monthlyUsed >= monthlyLimit) return { ok: false as const, status: 429, error: "You’ve reached this month’s AI limit. It resets on the first day of next month; saved materials and non-AI tools remain available." };
    if (globalDailyUsed >= globalLimit) return { ok: false as const, status: 429, error: "The shared AI allowance is used for today. Try again after the daily reset." };
    if (providerDailyUsed >= providerLimit) return { ok: false as const, status: 429, error: `The shared ${provider === "gemini" ? "Gemini" : "OpenRouter"} allowance is used for today. Choose another configured provider or try again after the daily reset.` };

    await database.query("INSERT INTO ai_usage(id,user_id,feature,provider,model,status) VALUES(?,?,?,?,?,'pending')",
      [requestId, userId, feature, provider, model]);
    return { ok: true as const, requestId, dailyLimit, dailyRemaining: Math.max(0, dailyLimit - dailyUsed - 1) };
  });
}
