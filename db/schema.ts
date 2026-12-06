import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import type {
  ClaimFlag,
  DraftGenerationMethod,
  DraftSentence,
  DraftTone,
  EvidenceRef,
} from "../lib/draft-types.ts";

export const FACT_TYPES = [
  "education",
  "company",
  "skill",
  "interest",
  "project",
  "coursework",
] as const;
export type FactType = (typeof FACT_TYPES)[number];

export const OUTREACH_STATUSES = [
  "drafted",
  "sent_test",
  "replied",
  "followup",
  "closed",
] as const;
export type OutreachStatus = (typeof OUTREACH_STATUSES)[number];

export const JOB_STATUSES = [
  "queued",
  "running",
  "completed",
  "failed",
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export type MatchReasonKind =
  | "college"
  | "company"
  | "skill"
  | "interest"
  | "city"
  | "sector";

export interface MatchReason {
  kind: MatchReasonKind;
  text: string;
  user_fact_id: number | null;
  evidence: string;
  weight: number;
}

export interface MatchBreakdown {
  same_college: number;
  same_past_company: number;
  skill_overlap: number;
  interest_overlap: number;
  same_city: number;
  sector_match: number;
  semantic_similarity: number;
  semantic_raw: number;
  similarity_mode: "semantic" | "lexical";
  raw_score: number;
  normalized_score: number;
}

export interface DraftEvidence {
  sentenceIndex: number;
  factId: number;
  claim?: string;
}

export interface DraftStoredPayload {
  version: 2;
  tone: DraftTone;
  method: DraftGenerationMethod;
  durationMs: number;
  noDirectOverlap: boolean;
  sentences: DraftSentence[];
  evidenceUsed: EvidenceRef[];
  flags: ClaimFlag[];
  fallbackReason?: string | null;
  isFollowup?: boolean;
}

export interface EmailBreakdown {
  score: number;
  pattern_prior: number;
  mx: string;
  smtp: string;
  catch_all: boolean;
  notes: string[];
  pattern?: string;
  mode?: "smtp_on" | "pattern_only";
}

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  college: text("college"),
  graduationYear: integer("graduation_year"),
  cvText: text("cv_text"),
  createdAt: text("created_at")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});

export const facts = sqliteTable(
  "facts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type", { enum: FACT_TYPES }).notNull(),
    value: text("value").notNull(),
    sourceSnippet: text("source_snippet"),
  },
  (table) => [index("facts_user_id_idx").on(table.userId)]
);

export const startups = sqliteTable("startups", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  website: text("website"),
  domain: text("domain").notNull().unique(),
  sector: text("sector"),
  stage: text("stage"),
  city: text("city"),
  teamSize: text("team_size"),
  whyGood: text("why_good"),
  sourceUrl: text("source_url"),
});

export const founders = sqliteTable(
  "founders",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    startupId: integer("startup_id")
      .notNull()
      .references(() => startups.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    role: text("role"),
    linkedinUrl: text("linkedin_url"),
    bio: text("bio"),
    education: text("education"),
    pastCompanies: text("past_companies", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    skills: text("skills", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    interests: text("interests", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    email: text("email"),
    emailStatus: text("email_status").notNull().default("unverified"),
    emailConfidence: real("email_confidence"),
    emailBreakdown: text("email_breakdown", { mode: "json" }).$type<EmailBreakdown | null>(),
    sourceUrl: text("source_url"),
  },
  (table) => [
    index("founders_startup_id_idx").on(table.startupId),
    index("founders_email_status_idx").on(table.emailStatus),
    uniqueIndex("founders_startup_id_name_unique").on(
      table.startupId,
      table.name
    ),
  ]
);

export const founderEmbeddings = sqliteTable("founder_embeddings", {
  founderId: integer("founder_id")
    .primaryKey()
    .references(() => founders.id, { onDelete: "cascade" }),
  vector: text("vector", { mode: "json" }).$type<number[]>().notNull(),
  model: text("model").notNull(),
  createdAt: text("created_at")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});

export const matches = sqliteTable(
  "matches",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    founderId: integer("founder_id")
      .notNull()
      .references(() => founders.id, { onDelete: "cascade" }),
    score: real("score").notNull().default(0),
    reasons: text("reasons", { mode: "json" })
      .$type<MatchReason[]>()
      .notNull()
      .default(sql`'[]'`),
    breakdown: text("breakdown", { mode: "json" }).$type<MatchBreakdown | null>(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.founderId] }),
    index("matches_user_id_score_idx").on(table.userId, table.score),
  ]
);

export const savedFounders = sqliteTable(
  "saved_founders",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    founderId: integer("founder_id")
      .notNull()
      .references(() => founders.id, { onDelete: "cascade" }),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("saved_founders_user_id_idx").on(table.userId),
    uniqueIndex("saved_founders_user_id_founder_id_unique").on(
      table.userId,
      table.founderId
    ),
  ]
);

export const drafts = sqliteTable(
  "drafts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    founderId: integer("founder_id")
      .notNull()
      .references(() => founders.id, { onDelete: "cascade" }),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    evidence: text("evidence", { mode: "json" })
      .$type<DraftStoredPayload | DraftEvidence[]>()
      .notNull()
      .default(sql`'[]'`),
    status: text("status").notNull().default("draft"),
  },
  (table) => [index("drafts_user_id_founder_id_idx").on(table.userId, table.founderId)]
);

export const outreach = sqliteTable(
  "outreach",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    founderId: integer("founder_id")
      .notNull()
      .references(() => founders.id, { onDelete: "cascade" }),
    draftId: integer("draft_id")
      .notNull()
      .references(() => drafts.id, { onDelete: "cascade" }),
    status: text("status", { enum: OUTREACH_STATUSES })
      .notNull()
      .default("drafted"),
    notes: text("notes"),
    sentAt: text("sent_at"),
    followupDueAt: text("followup_due_at"),
    isDemo: integer("is_demo", { mode: "boolean" }).notNull().default(false),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("outreach_status_idx").on(table.status),
    index("outreach_user_id_status_idx").on(table.userId, table.status),
  ]
);

export const jobs = sqliteTable(
  "jobs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    type: text("type").notNull(),
    payload: text("payload", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'`),
    status: text("status", { enum: JOB_STATUSES })
      .notNull()
      .default("queued"),
    result: text("result", { mode: "json" }).$type<Record<
      string,
      unknown
    > | null>(),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("jobs_status_idx").on(table.status)]
);
