import path from "node:path";
import { pathToFileURL } from "node:url";
import { count } from "drizzle-orm";
import { db, sqlite } from "../db/index.ts";
import { runMigrations } from "../db/migrate.ts";
import { founders, startups } from "../db/schema.ts";
import { validateDataFiles } from "./validate-data.ts";

export const SEED_FILES = {
  startups: "data/startups.csv",
  founders: "data/founders.csv",
} as const;

export interface SeedResult {
  upsertedStartups: number;
  upsertedFounders: number;
  totalStartups: number;
  totalFounders: number;
}

/**
 * Loads curated startups and founders CSVs into SQLite idempotently.
 * Intentionally reads only SEED_FILES (never data/sample-fake.csv).
 */
export function seedFromCsv(
  startupsPath = path.resolve(process.cwd(), SEED_FILES.startups),
  foundersPath = path.resolve(process.cwd(), SEED_FILES.founders)
): SeedResult {
  runMigrations();

  const report = validateDataFiles(startupsPath, foundersPath);
  if (report.errorCount > 0) {
    const details = report.problems
      .filter((p) => p.severity === "error")
      .map((p) => `${p.file}:${p.lineNumber} - ${p.message}`)
      .join("\n");
    throw new Error(`CSV validation failed before seed:\n${details}`);
  }

  db.transaction((tx) => {
    const startupIdByDomain = new Map<string, number>();

    for (const s of report.startups) {
      const inserted = tx
        .insert(startups)
        .values({
          name: s.name,
          website: s.website || null,
          domain: s.domain,
          sector: s.sector || null,
          stage: s.stage || null,
          city: s.city || null,
          teamSize: s.teamSize || null,
          whyGood: s.whyGood,
          sourceUrl: s.sourceUrl,
        })
        .onConflictDoUpdate({
          target: startups.domain,
          set: {
            name: s.name,
            website: s.website || null,
            sector: s.sector || null,
            stage: s.stage || null,
            city: s.city || null,
            teamSize: s.teamSize || null,
            whyGood: s.whyGood,
            sourceUrl: s.sourceUrl,
          },
        })
        .returning({ id: startups.id, domain: startups.domain })
        .get();

      startupIdByDomain.set(inserted.domain, inserted.id);
    }

    for (const f of report.founders) {
      const startupId = startupIdByDomain.get(f.startupDomain);
      if (!startupId) {
        throw new Error(
          `Missing startup_id for founder "${f.name}" (${f.startupDomain})`
        );
      }

      tx.insert(founders)
        .values({
          startupId,
          name: f.name,
          role: f.role || null,
          linkedinUrl: f.linkedinUrl || null,
          bio: f.bio || null,
          education: f.education || null,
          pastCompanies: f.pastCompanies,
          skills: f.skills,
          interests: f.interests,
          emailStatus: "unverified",
          sourceUrl: f.sourceUrl || null,
        })
        .onConflictDoUpdate({
          target: [founders.startupId, founders.name],
          set: {
            role: f.role || null,
            linkedinUrl: f.linkedinUrl || null,
            bio: f.bio || null,
            education: f.education || null,
            pastCompanies: f.pastCompanies,
            skills: f.skills,
            interests: f.interests,
            sourceUrl: f.sourceUrl || null,
          },
        })
        .run();
    }
  });

  const [{ total: totalStartups }] = db
    .select({ total: count() })
    .from(startups)
    .all();
  const [{ total: totalFounders }] = db
    .select({ total: count() })
    .from(founders)
    .all();

  return {
    upsertedStartups: report.startups.length,
    upsertedFounders: report.founders.length,
    totalStartups,
    totalFounders,
  };
}

const isMain =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  try {
    const result = seedFromCsv();
    console.log(
      `Seeded ${result.upsertedStartups} startup(s) (total in DB: ${result.totalStartups}) and ${result.upsertedFounders} founder(s) (total in DB: ${result.totalFounders}).`
    );
  } catch (err) {
    console.error("Seed failed:", err);
    process.exitCode = 1;
  } finally {
    sqlite.close();
  }
}
