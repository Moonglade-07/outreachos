import { eq } from "drizzle-orm";
import { db } from "../db/index.ts";
import {
  facts,
  founders,
  matches,
  startups,
  type MatchBreakdown,
  type MatchReason,
} from "../db/schema.ts";
import { scoreMatch } from "./match.ts";
import { computeFounderSimilarities } from "./similarity.ts";

export interface RankedFounderItem {
  founderId: number;
  founderName: string;
  role: string | null;
  startupId: number;
  startupName: string;
  startupDomain: string;
  sector: string | null;
  stage: string | null;
  city: string | null;
  emailStatus: string;
  score: number;
  reasons: MatchReason[];
  breakdown: MatchBreakdown;
}

export interface RankFoundersOptions {
  forceLexical?: boolean;
}

/**
 * Loads matchable user facts and all founders joined with startups in one query,
 * scores every founder (ignoring coursework facts and email confidence), upserts
 * into matches in one SQLite transaction, and returns the sorted list.
 */
export async function rankFounders(
  userId: number,
  options: RankFoundersOptions = {}
): Promise<RankedFounderItem[]> {
  const userFactRows = db
    .select({
      id: facts.id,
      type: facts.type,
      value: facts.value,
    })
    .from(facts)
    .where(eq(facts.userId, userId))
    .all();

  const matchableUserFacts = userFactRows.filter(
    (fact) => fact.type !== "coursework"
  );

  if (matchableUserFacts.length === 0) {
    db.delete(matches).where(eq(matches.userId, userId)).run();
    return [];
  }

  const joinedRows = db
    .select({
      founderId: founders.id,
      founderName: founders.name,
      founderRole: founders.role,
      founderBio: founders.bio,
      founderEducation: founders.education,
      founderPastCompanies: founders.pastCompanies,
      founderSkills: founders.skills,
      founderInterests: founders.interests,
      founderEmailStatus: founders.emailStatus,
      startupId: startups.id,
      startupName: startups.name,
      startupDomain: startups.domain,
      startupSector: startups.sector,
      startupStage: startups.stage,
      startupCity: startups.city,
      startupWhyGood: startups.whyGood,
    })
    .from(founders)
    .innerJoin(startups, eq(founders.startupId, startups.id))
    .all();

  if (joinedRows.length === 0) {
    return [];
  }

  const similarity = await computeFounderSimilarities(
    matchableUserFacts,
    joinedRows.map((row) => ({
      founderId: row.founderId,
      bio: row.founderBio,
      skills: row.founderSkills ?? [],
      interests: row.founderInterests ?? [],
      whyGood: row.startupWhyGood,
    })),
    { forceLexical: options.forceLexical }
  );

  const scored: RankedFounderItem[] = joinedRows.map((row) => {
    const semRaw = similarity.scores.get(row.founderId) ?? 0;
    const matchResult = scoreMatch(
      matchableUserFacts,
      {
        id: row.founderId,
        name: row.founderName,
        education: row.founderEducation,
        pastCompanies: row.founderPastCompanies ?? [],
        skills: row.founderSkills ?? [],
        interests: row.founderInterests ?? [],
      },
      {
        id: row.startupId,
        name: row.startupName,
        sector: row.startupSector,
        city: row.startupCity,
        whyGood: row.startupWhyGood,
      },
      {
        semanticSimilarity: semRaw,
        similarityMode: similarity.mode,
      }
    );

    return {
      founderId: row.founderId,
      founderName: row.founderName,
      role: row.founderRole,
      startupId: row.startupId,
      startupName: row.startupName,
      startupDomain: row.startupDomain,
      sector: row.startupSector,
      stage: row.startupStage,
      city: row.startupCity,
      emailStatus: row.founderEmailStatus,
      score: matchResult.score,
      reasons: matchResult.reasons,
      breakdown: matchResult.breakdown,
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.breakdown.raw_score !== a.breakdown.raw_score) {
      return b.breakdown.raw_score - a.breakdown.raw_score;
    }
    return a.founderName.localeCompare(b.founderName);
  });

  db.transaction((tx) => {
    tx.delete(matches).where(eq(matches.userId, userId)).run();
    tx.insert(matches)
      .values(
        scored.map((item) => ({
          userId,
          founderId: item.founderId,
          score: item.score,
          reasons: item.reasons,
          breakdown: item.breakdown,
        }))
      )
      .run();
  });

  return scored;
}
