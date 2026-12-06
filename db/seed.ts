import path from "node:path";
import { pathToFileURL } from "node:url";
import { count } from "drizzle-orm";
import { db, sqlite } from "./index.ts";
import { runMigrations } from "./migrate.ts";
import { startups } from "./schema.ts";

/**
 * Idempotent database seed stub.
 * Extend this module to load curated Indian startups and founder records.
 */
export async function seed(): Promise<void> {
  runMigrations();

  const [{ total }] = db
    .select({ total: count() })
    .from(startups)
    .all();

  if (total > 0) {
    console.log(`Seed skipped: ${total} startup(s) already present.`);
    return;
  }

  // Stub placeholder: add Indian startup dataset ingestion here.
  console.log("Seed stub complete: schema ready, no seed records inserted yet.");
}

const isMain =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  seed()
    .catch((err) => {
      console.error("Seed failed:", err);
      process.exitCode = 1;
    })
    .finally(() => {
      sqlite.close();
    });
}
