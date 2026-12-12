import { cookies } from "next/headers";
import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { db } from "@/lib/db";
import { emailVerificationRequired } from "@/lib/auth-settings";

const scrypt = promisify(scryptCallback);
const COOKIE = "student_os_session";
const SESSION_MS = 14 * 24 * 60 * 60 * 1000;
export const hashSessionValue = (value: string) => createHash("sha256").update(value).digest("hex");

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const key = (await scrypt(password, salt, 64)) as Buffer;
  return `${salt}:${key.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string) {
  const [salt, expected] = stored.split(":");
  if (!salt || !expected) return false;
  const key = (await scrypt(password, salt, 64)) as Buffer;
  const expectedBuffer = Buffer.from(expected, "hex");
  return key.length === expectedBuffer.length && timingSafeEqual(key, expectedBuffer);
}

export async function createSession(userId: string) {
  const token = randomBytes(32).toString("base64url");
  const expires = Date.now() + SESSION_MS;
  await db().query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)", [hashSessionValue(token), userId, expires]);
  const jar = await cookies();
  jar.set(COOKIE, token, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production",
    path: "/", expires: new Date(expires),
  });
}

export async function currentUser() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (!token) return null;
  const verifiedFilter = emailVerificationRequired() ? "AND u.email_verified_at IS NOT NULL" : "";
  const result = await db().query<{ id: string; name: string; email: string }>(`SELECT u.id, u.name, u.email FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.expires_at>? ${verifiedFilter}`, [hashSessionValue(token), Date.now()]);
  return result.rows[0] ?? null;
}

export async function endSession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await db().query("DELETE FROM sessions WHERE token_hash=?", [hashSessionValue(token)]);
  jar.delete(COOKIE);
}

export const newId = () => randomUUID();

