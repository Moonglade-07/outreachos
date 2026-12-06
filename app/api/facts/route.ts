import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { FACT_TYPES, facts, users } from "@/db/schema";
import { deduplicateFacts, type ExtractedFact } from "@/lib/extract";
import { rankFounders } from "@/lib/match-service";
import { getOrCreateUser, getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

const factInputSchema = z.object({
  type: z.enum(FACT_TYPES),
  value: z.string().trim().min(1).max(400),
  source_snippet: z.string().trim().min(1).max(600),
});

const saveFactsSchema = z.object({
  facts: z.array(factInputSchema).max(100),
});

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ user: null, facts: [] });
  }

  const rows = db
    .select({
      id: facts.id,
      type: facts.type,
      value: facts.value,
      sourceSnippet: facts.sourceSnippet,
    })
    .from(facts)
    .where(eq(facts.userId, user.id))
    .all()
    .map((row) => ({
      id: row.id,
      type: row.type,
      value: row.value,
      source_snippet: row.sourceSnippet ?? row.value,
    }));

  return NextResponse.json({ user, facts: rows });
}

export async function PUT(request: Request) {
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

  const parsed = saveFactsSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid facts payload.",
        issues: parsed.error.issues,
      },
      { status: 400 }
    );
  }

  const cleanedFacts: ExtractedFact[] = deduplicateFacts(parsed.data.facts);
  const firstEducation =
    cleanedFacts.find((fact) => fact.type === "education")?.value ?? null;

  const savedRows = db.transaction((tx) => {
    tx.delete(facts).where(eq(facts.userId, user.id)).run();
    tx.update(users)
      .set({ college: firstEducation })
      .where(eq(users.id, user.id))
      .run();

    if (cleanedFacts.length === 0) {
      return [];
    }

    return tx
      .insert(facts)
      .values(
        cleanedFacts.map((fact) => ({
          userId: user.id,
          type: fact.type,
          value: fact.value,
          sourceSnippet: fact.source_snippet,
        }))
      )
      .returning({
        id: facts.id,
        type: facts.type,
        value: facts.value,
        sourceSnippet: facts.sourceSnippet,
      })
      .all();
  });

  const ranked = await rankFounders(user.id);

  return NextResponse.json({
    savedCount: savedRows.length,
    rankedCount: ranked.length,
    facts: savedRows.map((row) => ({
      id: row.id,
      type: row.type,
      value: row.value,
      source_snippet: row.sourceSnippet ?? row.value,
    })),
  });
}
