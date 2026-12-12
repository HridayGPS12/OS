import { randomUUID } from "node:crypto";

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
  })[character] || character);
}

export function emailDeliveryReady() {
  if (process.env.NODE_ENV !== "production" && !process.env.RESEND_API_KEY) return true;
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM && process.env.APP_URL);
}

export function verificationUrl(origin: string, token: string) {
  const base = process.env.APP_URL || origin;
  const url = new URL("/api/auth/verify", base);
  url.searchParams.set("token", token);
  return url.toString();
}

export async function sendVerificationEmail({ to, name, url }: { to: string; name: string; url: string }) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey && process.env.NODE_ENV !== "production") {
    console.info("Student OS local email verification link:", url);
    return { developmentUrl: url };
  }
  if (!apiKey || !process.env.EMAIL_FROM || !process.env.APP_URL) throw new Error("Verification email is not configured.");
  const safeName = escapeHtml(name);
  const safeUrl = escapeHtml(url);
  const response = await fetch(process.env.RESEND_API_URL || "https://api.resend.com/emails", {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
      "idempotency-key": `student-os-verify-${randomUUID()}`,
    },
    signal: AbortSignal.timeout(12000),
    body: JSON.stringify({
      from: process.env.EMAIL_FROM,
      to: [to],
      subject: "Verify your Student OS email",
      text: `Hi ${name},\n\nVerify your email to activate your Student OS account:\n${url}\n\nThis link expires in 24 hours. If you did not create this account, you can ignore this email.`,
      html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#202033"><h1>Welcome to Student OS</h1><p>Hi ${safeName},</p><p>Verify your email to activate your account and protect your student AI allowance.</p><p><a href="${safeUrl}" style="display:inline-block;padding:12px 18px;border-radius:8px;background:#765fd0;color:white;text-decoration:none">Verify email</a></p><p>This link expires in 24 hours. If you did not create this account, you can ignore this email.</p></div>`,
    }),
  });
  if (!response.ok) {
    const details = await response.text().catch(() => "");
    console.error("Verification email send failed", response.status, details.slice(0, 300));
    throw new Error("Verification email could not be sent.");
  }
  return { developmentUrl: undefined };
}
