import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { founders, savedFounders } from "@/db/schema";
import { getOrCreateUser, getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

const toggleSavedSchema = z.object({
  founderId: z.coerce.number().int().positive(),
});

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ founderIds: [] });
  }

  const rows = db
    .select({ founderId: savedFounders.founderId })
    .from(savedFounders)
    .where(eq(savedFounders.userId, user.id))
    .all();

  return NextResponse.json({
    founderIds: rows.map((row) => row.founderId),
  });
}

export async function POST(request: Request) {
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

  const parsed = toggleSavedSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid founderId.", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const { founderId } = parsed.data;
  const founderExists = db
    .select({ id: founders.id })
    .from(founders)
    .where(eq(founders.id, founderId))
    .limit(1)
    .all()[0];

  if (!founderExists) {
    return NextResponse.json({ error: "Founder not found." }, { status: 404 });
  }

  const saved = db.transaction((tx) => {
    const existing = tx
      .select({ founderId: savedFounders.founderId })
      .from(savedFounders)
      .where(
        and(
          eq(savedFounders.userId, user.id),
          eq(savedFounders.founderId, founderId)
        )
      )
      .limit(1)
      .all()[0];

    if (existing) {
      tx.delete(savedFounders)
        .where(
          and(
            eq(savedFounders.userId, user.id),
            eq(savedFounders.founderId, founderId)
          )
        )
        .run();
      return false;
    }

    tx.insert(savedFounders)
      .values({
        userId: user.id,
        founderId,
        createdAt: new Date().toISOString(),
      })
      .run();
    return true;
  });

  return NextResponse.json({ saved, founderId });
}
