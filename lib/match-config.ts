import type { FactType } from "../db/schema.ts";

/**
 * Only these extracted user fact types participate in founder matching and ranking.
 * Stored "coursework" facts are intentionally excluded.
 */
export const MATCHABLE_FACT_TYPES: readonly Exclude<FactType, "coursework">[] = [
  "education",
  "company",
  "skill",
  "interest",
  "project",
] as const;

/**
 * Rule-based and semantic scoring weights for student-to-founder matching.
 */
export const MATCH_WEIGHTS = {
  /** Points awarded when the student and founder share a canonical college/institution. */
  same_college: 30,
  /** Points awarded when a student company fact matches a founder's past company (or startup). */
  same_past_company: 25,
  /** Points awarded per shared normalized skill between student and founder (up to skill_overlap_cap). */
  skill_overlap: 4,
  /** Maximum total points contributed by shared skills (4 skills x 4 points). */
  skill_overlap_cap: 16,
  /** Points awarded per shared interest between student and founder (up to interest_overlap_cap). */
  interest_overlap: 6,
  /** Maximum total points contributed by shared interests (3 interests x 6 points). */
  interest_overlap_cap: 18,
  /** Points awarded when the student profile mentions the startup's city. */
  same_city: 4,
  /** Points awarded when a student interest matches the startup's sector tags. */
  sector_match: 7,
  /** Maximum minor similarity boost (0..1 cosine/lexical similarity scaled to 15). */
  semantic_similarity_max: 15,
} as const;

/**
 * Sum of all maximum component contributions prior to 0-100 normalization.
 */
export const MAX_RAW_MATCH_SCORE =
  MATCH_WEIGHTS.same_college +
  MATCH_WEIGHTS.same_past_company +
  MATCH_WEIGHTS.skill_overlap_cap +
  MATCH_WEIGHTS.interest_overlap_cap +
  MATCH_WEIGHTS.same_city +
  MATCH_WEIGHTS.sector_match +
  MATCH_WEIGHTS.semantic_similarity_max;

/**
 * Output bounds for final normalized match scores.
 */
export const MATCH_SCORE_MIN = 0;
export const MATCH_SCORE_MAX = 100;

export type MatchStrengthLabel = "Strong" | "Good" | "Fair" | "Low";

/**
 * Score thresholds mapping normalized 0-100 scores to human-readable match strength labels.
 */
export const MATCH_LABELS = [
  { minScore: 35, label: "Strong" },
  { minScore: 20, label: "Good" },
  { minScore: 8, label: "Fair" },
  { minScore: 0, label: "Low" },
] as const;

export function matchLabel(score: number): MatchStrengthLabel {
  const normalized = Math.max(0, Math.min(100, Math.round(score)));
  for (const tier of MATCH_LABELS) {
    if (normalized >= tier.minScore) {
      return tier.label;
    }
  }
  return "Low";
}
