import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";

type EmailTransport =
  | { provider: "resend"; apiKey: string; from: string }
  | { provider: "smtp"; host: string; port: number; secure: boolean; user: string; password: string; from: string }
  | null;

function configuredEmailTransport(): EmailTransport {
  const requestedProvider = process.env.EMAIL_PROVIDER?.trim().toLowerCase();
  const useSmtp = requestedProvider === "smtp" || (!requestedProvider && Boolean(process.env.SMTP_HOST));

  if (useSmtp) {
    const host = process.env.SMTP_HOST?.trim();
    const port = Number(process.env.SMTP_PORT || 465);
    const user = process.env.SMTP_USER?.trim();
    const password = process.env.SMTP_PASS;
    const from = process.env.EMAIL_FROM?.trim();
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || !user || !password || !from || !process.env.APP_URL) return null;
    return { provider: "smtp", host, port, secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : port === 465, user, password, from };
  }

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM?.trim();
  if (!apiKey || !from || !process.env.APP_URL || (requestedProvider && requestedProvider !== "resend")) return null;
  return { provider: "resend", apiKey, from };
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
  })[character] || character);
}

export function emailDeliveryReady() {
  if (process.env.NODE_ENV !== "production" && !configuredEmailTransport()) return true;
  return Boolean(configuredEmailTransport());
}

export function verificationUrl(origin: string, token: string) {
  const base = process.env.APP_URL || origin;
  const url = new URL("/api/auth/verify", base);
  url.searchParams.set("token", token);
  return url.toString();
}

export async function sendVerificationEmail({ to, name, url }: { to: string; name: string; url: string }) {
  const transport = configuredEmailTransport();
  if (!transport && process.env.NODE_ENV !== "production") {
    console.info("Student OS local email verification link:", url);
    return { developmentUrl: url };
  }
  if (!transport) throw new Error("Verification email is not configured.");
  const safeName = escapeHtml(name);
  const safeUrl = escapeHtml(url);
  const text = `Hi ${name},\n\nVerify your email to activate your Student OS account:\n${url}\n\nThis link expires in 24 hours. If you did not create this account, you can ignore this email.`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#202033"><h1>Welcome to Student OS</h1><p>Hi ${safeName},</p><p>Verify your email to activate your account and protect your student AI allowance.</p><p><a href="${safeUrl}" style="display:inline-block;padding:12px 18px;border-radius:8px;background:#765fd0;color:white;text-decoration:none">Verify email</a></p><p>This link expires in 24 hours. If you did not create this account, you can ignore this email.</p></div>`;

  if (transport.provider === "smtp") {
    const client = nodemailer.createTransport({
      host: transport.host,
      port: transport.port,
      secure: transport.secure,
      auth: { user: transport.user, pass: transport.password },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 12000,
    });
    await client.sendMail({ from: transport.from, to, subject: "Verify your Student OS email", text, html });
    return { developmentUrl: undefined };
  }

  const response = await fetch(process.env.RESEND_API_URL || "https://api.resend.com/emails", {
    method: "POST",
    headers: {
      authorization: `Bearer ${transport.apiKey}`,
      "content-type": "application/json",
      "idempotency-key": `student-os-verify-${randomUUID()}`,
    },
    signal: AbortSignal.timeout(12000),
    body: JSON.stringify({
      from: transport.from,
      to: [to],
      subject: "Verify your Student OS email",
      text,
      html,
    }),
  });
  if (!response.ok) {
    const details = await response.text().catch(() => "");
    console.error("Verification email send failed", response.status, details.slice(0, 300));
    throw new Error("Verification email could not be sent.");
  }
  return { developmentUrl: undefined };
}

