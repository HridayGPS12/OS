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

export function quotaSnapshot(userId: string) {
  const database = db();
  const overrides = database.prepare("SELECT daily_limit,monthly_limit FROM user_ai_limits WHERE user_id=?")
    .get(userId) as { daily_limit: number | null; monthly_limit: number | null } | undefined;
  const dailyLimit = overrides?.daily_limit ?? envLimit("MAX_DAILY_AI_REQUESTS", 20, 1000);
  const monthlyLimit = overrides?.monthly_limit ?? envLimit("MAX_MONTHLY_AI_REQUESTS", 400, 100000);
  const counts = database.prepare(`SELECT
    sum(CASE WHEN created_at >= date('now') THEN 1 ELSE 0 END) AS daily,
    sum(CASE WHEN strftime('%Y-%m',created_at)=strftime('%Y-%m','now') THEN 1 ELSE 0 END) AS monthly
    FROM ai_usage WHERE user_id=?`).get(userId) as { daily: number | null; monthly: number | null };
  return {
    dailyLimit, monthlyLimit, dailyUsed: counts.daily || 0, monthlyUsed: counts.monthly || 0,
    dailyRemaining: Math.max(0, dailyLimit - (counts.daily || 0)),
    monthlyRemaining: Math.max(0, monthlyLimit - (counts.monthly || 0)),
  };
}

export function reserveAIRequest({ userId, feature, provider, model }: {
  userId: string; feature: string; provider: ProviderId; model: string;
}) {
  const database = db();
  const requestId = newId();
  const dailyLimitDefault = envLimit("MAX_DAILY_AI_REQUESTS", 20, 1000);
  const monthlyLimitDefault = envLimit("MAX_MONTHLY_AI_REQUESTS", 400, 100000);
  const globalLimit = envLimit("MAX_GLOBAL_DAILY_AI_REQUESTS", 500, 1000000);
  const providerLimit = provider === "gemini"
    ? envLimit("MAX_DAILY_GEMINI_REQUESTS", 100, 1000000)
    : envLimit("MAX_DAILY_OPENROUTER_REQUESTS", 45, 1000000);
  database.exec("BEGIN IMMEDIATE");
  try {
    const overrides = database.prepare("SELECT daily_limit,monthly_limit FROM user_ai_limits WHERE user_id=?")
      .get(userId) as { daily_limit: number | null; monthly_limit: number | null } | undefined;
    const dailyLimit = overrides?.daily_limit ?? dailyLimitDefault;
    const monthlyLimit = overrides?.monthly_limit ?? monthlyLimitDefault;
    const userCounts = database.prepare(`SELECT
      sum(CASE WHEN created_at >= date('now') THEN 1 ELSE 0 END) AS daily,
      sum(CASE WHEN strftime('%Y-%m',created_at)=strftime('%Y-%m','now') THEN 1 ELSE 0 END) AS monthly
      FROM ai_usage WHERE user_id=?`).get(userId) as { daily: number | null; monthly: number | null };
    const globalCounts = database.prepare(`SELECT
      sum(CASE WHEN created_at >= date('now') THEN 1 ELSE 0 END) AS daily,
      sum(CASE WHEN provider=? AND created_at >= date('now') THEN 1 ELSE 0 END) AS provider_daily
      FROM ai_usage`).get(provider) as { daily: number | null; provider_daily: number | null };
    if ((userCounts.daily || 0) >= dailyLimit) {
      database.exec("ROLLBACK");
      return { ok: false as const, status: 429, error: "You’ve reached today’s AI limit. It resets at midnight UTC; saved materials and non-AI tools remain available." };
    }
    if ((userCounts.monthly || 0) >= monthlyLimit) {
      database.exec("ROLLBACK");
      return { ok: false as const, status: 429, error: "You’ve reached this month’s AI limit. It resets on the first day of next month; saved materials and non-AI tools remain available." };
    }
    if ((globalCounts.daily || 0) >= globalLimit) {
      database.exec("ROLLBACK");
      return { ok: false as const, status: 429, error: "The shared AI allowance is used for today. Try again after the daily reset." };
    }
    if ((globalCounts.provider_daily || 0) >= providerLimit) {
      database.exec("ROLLBACK");
      return { ok: false as const, status: 429, error: `The shared ${provider === "gemini" ? "Gemini" : "OpenRouter"} allowance is used for today. Choose another configured provider or try again after the daily reset.` };
    }
    database.prepare("INSERT INTO ai_usage(id,user_id,feature,provider,model,status) VALUES(?,?,?,?,?,'pending')")
      .run(requestId, userId, feature, provider, model);
    database.exec("COMMIT");
    return { ok: true as const, requestId, dailyLimit, dailyRemaining: Math.max(0, dailyLimit - (userCounts.daily || 0) - 1) };
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}
