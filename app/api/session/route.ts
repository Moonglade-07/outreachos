import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { users } from "@/db/schema";
import { getOrCreateUser, getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

const updateUserSchema = z.object({
  name: z.string().trim().min(1).max(120),
});

export async function GET() {
  const user = await getSessionUser();
  return NextResponse.json({ user });
}

export async function POST() {
  const user = await getOrCreateUser();
  return NextResponse.json({ user });
}

export async function PATCH(request: Request) {
  const user = await getOrCreateUser();

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  const parsed = updateUserSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Please enter a valid name.", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const updated = db
    .update(users)
    .set({ name: parsed.data.name })
    .where(eq(users.id, user.id))
    .returning({
      id: users.id,
      name: users.name,
      email: users.email,
      college: users.college,
      graduationYear: users.graduationYear,
      createdAt: users.createdAt,
    })
    .all()[0];

  return NextResponse.json({ user: updated ?? { ...user, name: parsed.data.name } });
}
