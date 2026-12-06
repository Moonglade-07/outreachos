import { eq } from "drizzle-orm";
import { OnboardingClient } from "@/components/onboarding/onboarding-client";
import { db } from "@/db";
import { facts, startups } from "@/db/schema";
import type { ExtractedFact } from "@/lib/extract";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function OnboardingPage() {
  const user = await getSessionUser();

  const existingFacts: ExtractedFact[] = user
    ? db
        .select({
          type: facts.type,
          value: facts.value,
          sourceSnippet: facts.sourceSnippet,
        })
        .from(facts)
        .where(eq(facts.userId, user.id))
        .all()
        .map((row) => ({
          type: row.type,
          value: row.value,
          source_snippet: row.sourceSnippet ?? row.value,
        }))
    : [];

  const sectorRows = db
    .selectDistinct({ sector: startups.sector })
    .from(startups)
    .all();
  const startupSectors = sectorRows
    .map((row) => row.sector)
    .filter((s): s is string => typeof s === "string" && s.trim().length > 0);

  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col px-6 py-10">
      <OnboardingClient
        hasSession={user !== null}
        initialFacts={existingFacts}
        startupSectors={startupSectors}
      />
    </main>
  );
}
