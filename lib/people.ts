import {
  and,
  asc,
  count,
  desc,
  eq,
  isNotNull,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { db } from "../db/index.ts";
import {
  facts,
  founders,
  matches,
  savedFounders,
  startups,
  type MatchBreakdown,
  type MatchReason,
} from "../db/schema.ts";
import { rankFounders } from "./match-service.ts";

export interface PeopleQueryInput {
  q?: string;
  sector?: string;
  city?: string;
  stage?: string;
  saved?: boolean;
  page?: number;
  pageSize?: number;
}

export interface RankedPersonItem {
  founderId: number;
  name: string;
  role: string | null;
  education: string | null;
  startupId: number;
  startupName: string;
  startupDomain: string;
  sector: string | null;
  stage: string | null;
  city: string | null;
  emailStatus: string;
  isSaved: boolean;
  score: number;
  reasons: MatchReason[];
  breakdown: MatchBreakdown | null;
}

export interface PeoplePageResponse {
  items: RankedPersonItem[];
  total: number;
  page: number;
  pageSize: number;
  hasProfileFacts: boolean;
  filters: {
    sectors: string[];
    cities: string[];
    stages: string[];
  };
}

export const DEFAULT_PEOPLE_PAGE_SIZE = 12;
export const MAX_PEOPLE_PAGE_SIZE = 24;

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function getDistinctFilterOptions() {
  const rows = db
    .select({
      sector: startups.sector,
      city: startups.city,
      stage: startups.stage,
    })
    .from(startups)
    .all();

  const sectors = new Set<string>();
  const cities = new Set<string>();
  const stages = new Set<string>();

  for (const row of rows) {
    if (row.sector?.trim()) sectors.add(row.sector.trim());
    if (row.city?.trim()) cities.add(row.city.trim());
    if (row.stage?.trim()) stages.add(row.stage.trim());
  }

  return {
    sectors: Array.from(sectors).sort(),
    cities: Array.from(cities).sort(),
    stages: Array.from(stages).sort(),
  };
}

export async function getRankedPeoplePage(
  userId: number | null,
  input: PeopleQueryInput = {}
): Promise<PeoplePageResponse> {
  const page = Math.max(1, Math.floor(input.page ?? 1));
  const pageSize = Math.min(
    MAX_PEOPLE_PAGE_SIZE,
    Math.max(1, Math.floor(input.pageSize ?? DEFAULT_PEOPLE_PAGE_SIZE))
  );
  const offset = (page - 1) * pageSize;
  const filters = getDistinctFilterOptions();

  if (!userId) {
    return {
      items: [],
      total: 0,
      page,
      pageSize,
      hasProfileFacts: false,
      filters,
    };
  }

  const factCountRow = db
    .select({ value: count() })
    .from(facts)
    .where(and(eq(facts.userId, userId), ne(facts.type, "coursework")))
    .all()[0];
  const hasProfileFacts = (factCountRow?.value ?? 0) > 0;

  if (!hasProfileFacts) {
    return {
      items: [],
      total: 0,
      page,
      pageSize,
      hasProfileFacts: false,
      filters,
    };
  }

  const existingMatchesCount = db
    .select({ value: count() })
    .from(matches)
    .where(eq(matches.userId, userId))
    .all()[0];

  if ((existingMatchesCount?.value ?? 0) === 0) {
    await rankFounders(userId);
  }

  const conditions: SQL[] = [eq(matches.userId, userId)];

  const q = input.q?.trim();
  if (q) {
    const pattern = `%${escapeLikePattern(q.toLowerCase())}%`;
    const qCond = or(
      sql`lower(${founders.name}) LIKE ${pattern} ESCAPE '\\'`,
      sql`lower(coalesce(${founders.role}, '')) LIKE ${pattern} ESCAPE '\\'`,
      sql`lower(${startups.name}) LIKE ${pattern} ESCAPE '\\'`,
      sql`lower(coalesce(${startups.sector}, '')) LIKE ${pattern} ESCAPE '\\'`,
      sql`lower(coalesce(${startups.city}, '')) LIKE ${pattern} ESCAPE '\\'`
    );
    if (qCond) conditions.push(qCond);
  }

  const sector = input.sector?.trim();
  if (sector && sector.toLowerCase() !== "all") {
    const sectorPattern = `%${escapeLikePattern(sector.toLowerCase())}%`;
    conditions.push(
      sql`lower(coalesce(${startups.sector}, '')) LIKE ${sectorPattern} ESCAPE '\\'`
    );
  }

  const city = input.city?.trim();
  if (city && city.toLowerCase() !== "all") {
    const normalizedCity =
      city.toLowerCase() === "bangalore" ? "bengaluru" : city.toLowerCase();
    const cityPattern = `%${escapeLikePattern(normalizedCity)}%`;
    conditions.push(
      sql`lower(coalesce(${startups.city}, '')) LIKE ${cityPattern} ESCAPE '\\'`
    );
  }

  const stage = input.stage?.trim();
  if (stage && stage.toLowerCase() !== "all") {
    conditions.push(sql`lower(coalesce(${startups.stage}, '')) = ${stage.toLowerCase()}`);
  }

  if (input.saved) {
    conditions.push(isNotNull(savedFounders.founderId));
  }

  const whereClause = and(...conditions);

  const totalRow = db
    .select({ value: count() })
    .from(matches)
    .innerJoin(founders, eq(matches.founderId, founders.id))
    .innerJoin(startups, eq(founders.startupId, startups.id))
    .leftJoin(
      savedFounders,
      and(eq(savedFounders.founderId, founders.id), eq(savedFounders.userId, userId))
    )
    .where(whereClause)
    .all()[0];

  const total = totalRow?.value ?? 0;

  const rows = db
    .select({
      founderId: founders.id,
      name: founders.name,
      role: founders.role,
      education: founders.education,
      startupId: startups.id,
      startupName: startups.name,
      startupDomain: startups.domain,
      sector: startups.sector,
      stage: startups.stage,
      city: startups.city,
      emailStatus: founders.emailStatus,
      savedFounderId: savedFounders.founderId,
      score: matches.score,
      reasons: matches.reasons,
      breakdown: matches.breakdown,
    })
    .from(matches)
    .innerJoin(founders, eq(matches.founderId, founders.id))
    .innerJoin(startups, eq(founders.startupId, startups.id))
    .leftJoin(
      savedFounders,
      and(eq(savedFounders.founderId, founders.id), eq(savedFounders.userId, userId))
    )
    .where(whereClause)
    .orderBy(desc(matches.score), asc(founders.name))
    .limit(pageSize)
    .offset(offset)
    .all();

  return {
    items: rows.map((row) => ({
      founderId: row.founderId,
      name: row.name,
      role: row.role,
      education: row.education,
      startupId: row.startupId,
      startupName: row.startupName,
      startupDomain: row.startupDomain,
      sector: row.sector,
      stage: row.stage,
      city: row.city,
      emailStatus: row.emailStatus,
      isSaved: row.savedFounderId !== null,
      score: row.score,
      reasons: row.reasons ?? [],
      breakdown: row.breakdown ?? null,
    })),
    total,
    page,
    pageSize,
    hasProfileFacts: true,
    filters,
  };
}
