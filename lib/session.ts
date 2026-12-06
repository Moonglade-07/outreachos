import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { db } from "../db/index.ts";
import { users } from "../db/schema.ts";

export const SESSION_COOKIE_NAME = "outreachos_uid";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

export interface SessionUser {
  id: number;
  name: string;
  email: string;
  college: string | null;
  graduationYear: number | null;
  createdAt: string;
}

const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  secure: process.env.COOKIE_SECURE === "true",
  maxAge: SESSION_MAX_AGE_SECONDS,
};

const USER_SELECT = {
  id: users.id,
  name: users.name,
  email: users.email,
  college: users.college,
  graduationYear: users.graduationYear,
  createdAt: users.createdAt,
};

export function parseSessionUserId(rawValue: string | undefined): number | null {
  if (!rawValue) return null;
  const trimmed = rawValue.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return null;
  return parsed;
}

export function findSessionUserById(userId: number): SessionUser | null {
  const rows = db
    .select(USER_SELECT)
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
    .all();

  return rows[0] ?? null;
}

export function createAnonymousUser(): SessionUser {
  const placeholderEmail = `student-${crypto.randomUUID()}@local.invalid`;
  const [created] = db
    .insert(users)
    .values({
      name: "Student",
      email: placeholderEmail,
      createdAt: new Date().toISOString(),
    })
    .returning(USER_SELECT)
    .all();

  if (!created) {
    throw new Error("Failed to create anonymous user session.");
  }

  return created;
}

export function setSessionCookie(userId: number): void {
  cookies().set(SESSION_COOKIE_NAME, String(userId), SESSION_COOKIE_OPTIONS);
}

/**
 * Read-only session lookup safe for Server Components during rendering.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  const rawCookie = cookies().get(SESSION_COOKIE_NAME)?.value;
  const userId = parseSessionUserId(rawCookie);
  if (userId === null) return null;
  return findSessionUserById(userId);
}

/**
 * Returns the active user from the httpOnly cookie or creates a new anonymous
 * user and sets the cookie. Call from Route Handlers or Server Actions.
 */
export async function getOrCreateUser(): Promise<SessionUser> {
  const existing = await getSessionUser();
  if (existing) {
    return existing;
  }

  const created = createAnonymousUser();
  try {
    setSessionCookie(created.id);
  } catch (error) {
    db.delete(users).where(eq(users.id, created.id)).run();
    throw new Error(
      "Unable to set session cookie outside a Route Handler or Server Action.",
      { cause: error }
    );
  }

  return created;
}
