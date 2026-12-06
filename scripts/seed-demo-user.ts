import path from "node:path";
import { pathToFileURL } from "node:url";
import { eq } from "drizzle-orm";
import { db, sqlite } from "../db/index.ts";
import { runMigrations } from "../db/migrate.ts";
import { facts, users, type FactType } from "../db/schema.ts";

export const DEMO_USER_EMAIL = "demo-student@outreachos.local";

export interface DemoFactSeed {
  type: FactType;
  value: string;
  source_snippet: string;
}

export const DEMO_FACTS: DemoFactSeed[] = [
  {
    type: "education",
    value: "IIT Bombay",
    source_snippet: "B.Tech in Computer Science, IIT Bombay (Class of 2026)",
  },
  {
    type: "company",
    value: "Flipkart",
    source_snippet: "Software Engineering Intern at Flipkart (Summer 2025)",
  },
  {
    type: "skill",
    value: "Python",
    source_snippet: "Languages & Backend: Python, TypeScript, FastAPI",
  },
  {
    type: "skill",
    value: "TypeScript",
    source_snippet: "Languages & Backend: Python, TypeScript, FastAPI",
  },
  {
    type: "skill",
    value: "Next.js",
    source_snippet: "Frontend & Full-Stack: Next.js, React, Tailwind CSS",
  },
  {
    type: "skill",
    value: "FastAPI",
    source_snippet: "Languages & Backend: Python, TypeScript, FastAPI",
  },
  {
    type: "skill",
    value: "AI agents",
    source_snippet: "Built tool-calling AI agents and backend infrastructure",
  },
  {
    type: "interest",
    value: "voice AI",
    source_snippet:
      "Interests: voice AI, fintech infrastructure, early-stage devtools",
  },
  {
    type: "interest",
    value: "fintech",
    source_snippet:
      "Interests: voice AI, fintech infrastructure, early-stage devtools",
  },
  {
    type: "project",
    value:
      "IndicVoice — Real-time Indic voice AI assistant in Python and TypeScript",
    source_snippet:
      "IndicVoice — Real-time Indic voice AI assistant handling Hindi/English calls with Python, FastAPI, and TypeScript",
  },
];

export interface SeedDemoResult {
  user: {
    id: number;
    name: string;
    email: string;
    college: string | null;
    graduationYear: number | null;
    createdAt: string;
  };
  facts: DemoFactSeed[];
}

export function seedDemoUser(): SeedDemoResult {
  runMigrations();

  return db.transaction((tx) => {
    const existing = tx
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        college: users.college,
        graduationYear: users.graduationYear,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(eq(users.email, DEMO_USER_EMAIL))
      .limit(1)
      .all()[0];

    let demoUser = existing;
    if (!demoUser) {
      demoUser = tx
        .insert(users)
        .values({
          name: "Demo Student",
          email: DEMO_USER_EMAIL,
          college: "IIT Bombay",
          graduationYear: 2026,
          createdAt: new Date().toISOString(),
        })
        .returning({
          id: users.id,
          name: users.name,
          email: users.email,
          college: users.college,
          graduationYear: users.graduationYear,
          createdAt: users.createdAt,
        })
        .all()[0];
    } else {
      demoUser = tx
        .update(users)
        .set({
          name: "Demo Student",
          college: "IIT Bombay",
          graduationYear: 2026,
        })
        .where(eq(users.id, demoUser.id))
        .returning({
          id: users.id,
          name: users.name,
          email: users.email,
          college: users.college,
          graduationYear: users.graduationYear,
          createdAt: users.createdAt,
        })
        .all()[0];
    }

    if (!demoUser) {
      throw new Error("Failed to upsert demo user.");
    }

    tx.delete(facts).where(eq(facts.userId, demoUser.id)).run();
    const inserted = tx
      .insert(facts)
      .values(
        DEMO_FACTS.map((fact) => ({
          userId: demoUser.id,
          type: fact.type,
          value: fact.value,
          sourceSnippet: fact.source_snippet,
        }))
      )
      .returning({
        type: facts.type,
        value: facts.value,
        sourceSnippet: facts.sourceSnippet,
      })
      .all();

    return {
      user: demoUser,
      facts: inserted.map((row) => ({
        type: row.type,
        value: row.value,
        source_snippet: row.sourceSnippet ?? row.value,
      })),
    };
  });
}

const isMain =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const result = seedDemoUser();
  console.log(
    `Seeded demo user #${result.user.id} (${result.user.email}) with ${result.facts.length} facts.`
  );
  sqlite.close();
}
