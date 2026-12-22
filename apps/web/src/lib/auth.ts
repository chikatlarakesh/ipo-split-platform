import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { one, q } from "./db";

/**
 * One admin account, stored in the database with a salted scrypt hash (never in plain text).
 * The first start creates it and writes the initial credentials to apps/web/.admin-credentials.txt
 * (git-ignored). Change the password from the Settings page, then delete that file.
 */
const COOKIE = "ipo_admin";
const DEFAULT_USER = "admin";

function secret(): string {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not set (see apps/web/.env.example)");
  return s;
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [saltHex, hashHex] = stored.split(":");
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
  return timingSafeEqual(actual, expected);
}

/** Creates the admin on first run. Returns true if it was just created. */
export async function ensureAdmin(): Promise<boolean> {
  const existing = await one("SELECT username FROM admins LIMIT 1");
  if (existing) return false;
  const fromEnv = process.env.ADMIN_PASSWORD;
  if (!fromEnv && process.env.NODE_ENV === "production") {
    throw new Error("ADMIN_PASSWORD must be set in production (see apps/web/.env.example)");
  }
  const password = fromEnv || randomBytes(9).toString("base64url");
  await q("INSERT INTO admins (username, password_hash, created_at) VALUES ($1,$2,$3)", [
    DEFAULT_USER,
    hashPassword(password),
    Date.now(),
  ]);
  if (fromEnv) return true; // the password is already in your env file / host settings: never write it to disk too
  const file = path.join(process.cwd(), ".admin-credentials.txt");
  await writeFile(
    file,
    `Admin sign-in for IPO Split Matching\nusername: ${DEFAULT_USER}\npassword: ${password}\n\nChange the password on the Settings page, then delete this file.\n`,
    "utf8",
  );
  return true;
}

function sessionToken(username: string, passwordHash: string): string {
  return createHmac("sha256", secret()).update(`${username}:${passwordHash}`).digest("hex");
}

export async function checkLogin(username: string, password: string): Promise<boolean> {
  await ensureAdmin();
  const row = await one<{ username: string; password_hash: string }>("SELECT username, password_hash FROM admins WHERE username=$1", [
    username.trim(),
  ]);
  if (!row) {
    verifyPassword(password, "00:00"); // keep timing similar
    return false;
  }
  return verifyPassword(password, row.password_hash);
}

export async function startSession(username: string): Promise<void> {
  const row = await one<{ password_hash: string }>("SELECT password_hash FROM admins WHERE username=$1", [username.trim()]);
  if (!row) throw new Error("Unknown admin");
  (await cookies()).set(COOKIE, `${username.trim()}:${sessionToken(username.trim(), row.password_hash)}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 12,
  });
}

export async function endSession(): Promise<void> {
  (await cookies()).delete(COOKIE);
}

/** Call at the top of every admin page AND every server action. Returns the admin's username. */
export async function requireAdmin(): Promise<string> {
  await ensureAdmin();
  const v = (await cookies()).get(COOKIE)?.value ?? "";
  const i = v.indexOf(":");
  if (i > 0) {
    const username = v.slice(0, i);
    const token = v.slice(i + 1);
    const row = await one<{ password_hash: string }>("SELECT password_hash FROM admins WHERE username=$1", [username]);
    if (row) {
      const expected = Buffer.from(sessionToken(username, row.password_hash));
      const actual = Buffer.from(token);
      if (expected.length === actual.length && timingSafeEqual(expected, actual)) return username;
    }
  }
  redirect("/login");
}

export async function changeCredentials(username: string, currentPassword: string, newUsername: string, newPassword: string): Promise<string | null> {
  if (!(await checkLogin(username, currentPassword))) return "Current password is wrong";
  const user = newUsername.trim() || username;
  if (newPassword && newPassword.length < 8) return "New password must be at least 8 characters";
  const row = await one<{ password_hash: string }>("SELECT password_hash FROM admins WHERE username=$1", [username]);
  const hash = newPassword ? hashPassword(newPassword) : row!.password_hash;
  await q("UPDATE admins SET username=$2, password_hash=$3 WHERE username=$1", [username, user, hash]);
  return null;
}
