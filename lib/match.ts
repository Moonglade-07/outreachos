import type { FactType, MatchReason } from "../db/schema.ts";
import {
  canonicalizeSkill,
  extractCanonicalInstitutions,
} from "./extract.ts";
import {
  MATCH_SCORE_MAX,
  MATCH_SCORE_MIN,
  MATCH_WEIGHTS,
  MAX_RAW_MATCH_SCORE,
} from "./match-config.ts";

export interface MatchInputFact {
  id?: number | null;
  type: FactType;
  value: string;
}

export interface MatchInputFounder {
  id?: number;
  name: string;
  education: string | null;
  pastCompanies: string[];
  skills: string[];
  interests: string[];
}

export interface MatchInputStartup {
  id?: number;
  name: string;
  sector: string | null;
  city: string | null;
  whyGood?: string | null;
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

export interface ScoreMatchOptions {
  semanticSimilarity?: number;
  similarityMode?: "semantic" | "lexical";
}

export interface ScoreMatchResult {
  score: number;
  reasons: MatchReason[];
  breakdown: MatchBreakdown;
}

const CITY_ALIASES: Record<string, string> = {
  bangalore: "bengaluru",
  bengaluru: "bengaluru",
  bombay: "mumbai",
  mumbai: "mumbai",
  gurgaon: "gurugram",
  gurugram: "gurugram",
  "new delhi": "delhi",
  delhi: "delhi",
  ncr: "delhi",
};

const SECTOR_ALIASES: Record<string, string> = {
  devtools: "developer tools",
  "dev tools": "developer tools",
  "developer tools": "developer tools",
  voice: "voice ai",
  "voice ai": "voice ai",
  infra: "infrastructure",
  infrastructure: "infrastructure",
  fintech: "fintech",
  healthtech: "healthtech",
  wealthtech: "wealthtech",
  saas: "saas",
  travel: "travel",
  climate: "climate",
  ai: "ai",
};

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeComparable(text: string): string {
  return collapse(text)
    .toLowerCase()
    .replace(/[^a-z0-9+#. ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeSkillKey(raw: string): string {
  const canonical = canonicalizeSkill(raw);
  return normalizeComparable(canonical)
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeCompanyKey(raw: string): string {
  return normalizeComparable(raw)
    .replace(/\b(?:pvt|private|limited|ltd|inc|llc|corp|co)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function singularizePhrase(text: string): string {
  return text.replace(/\bagents\b/g, "agent").replace(/\bapps\b/g, "app");
}

function phraseBoundaryMatch(haystack: string, needle: string): boolean {
  if (!needle || needle.length < 3) return false;
  const escaped = escapeRegExp(needle);
  const regex = new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "i");
  return regex.test(haystack);
}

function interestsMatch(userValue: string, founderValue: string): boolean {
  const uNorm = normalizeComparable(userValue);
  const fNorm = normalizeComparable(founderValue);
  if (!uNorm || !fNorm) return false;
  if (uNorm === fNorm) return true;

  const uSing = singularizePhrase(uNorm);
  const fSing = singularizePhrase(fNorm);
  if (uSing === fSing) return true;

  if (uSing !== "ai" && uSing.length >= 4 && phraseBoundaryMatch(fSing, uSing)) {
    return true;
  }
  if (fSing !== "ai" && fSing.length >= 4 && phraseBoundaryMatch(uSing, fSing)) {
    return true;
  }

  return false;
}

function normalizeSectorTag(rawTag: string): string {
  const cleaned = normalizeComparable(rawTag);
  return SECTOR_ALIASES[cleaned] ?? cleaned;
}

function interestMatchesSector(
  interestValue: string,
  sectorString: string
): boolean {
  const userNorm = normalizeSectorTag(interestValue);
  if (!userNorm) return false;

  const sectorTags = sectorString
    .split("/")
    .map((part) => normalizeSectorTag(part))
    .filter(Boolean);

  for (const tag of sectorTags) {
    if (userNorm === tag) return true;
    if (tag === "ai" && (userNorm === "ai agents" || userNorm === "voice ai")) {
      return true;
    }
    if (userNorm !== "ai" && userNorm.length >= 4 && phraseBoundaryMatch(tag, userNorm)) {
      return true;
    }
    if (tag !== "ai" && tag.length >= 4 && phraseBoundaryMatch(userNorm, tag)) {
      return true;
    }
  }

  return false;
}

function normalizeCity(raw: string): string {
  const cleaned = normalizeComparable(raw);
  return CITY_ALIASES[cleaned] ?? cleaned;
}

export function scoreMatch(
  userFacts: MatchInputFact[],
  founder: MatchInputFounder,
  startup: MatchInputStartup,
  options: ScoreMatchOptions = {}
): ScoreMatchResult {
  // Ignore "coursework" facts completely during matching and ranking.
  const matchableFacts = userFacts.filter((fact) => fact.type !== "coursework");
  const reasons: MatchReason[] = [];

  // 1. Same college (30 pts max, awarded once)
  let sameCollegePts = 0;
  if (founder.education) {
    const founderInsts = extractCanonicalInstitutions(founder.education);
    const founderInstMap = new Map<string, string>();
    for (const inst of founderInsts) {
      const key = normalizeComparable(inst);
      if (key) founderInstMap.set(key, inst);
    }

    const eduFacts = matchableFacts.filter((f) => f.type === "education");
    for (const fact of eduFacts) {
      if (sameCollegePts > 0) break;
      const userInsts = extractCanonicalInstitutions(fact.value);
      for (const userInst of userInsts) {
        const key = normalizeComparable(userInst);
        const matched = founderInstMap.get(key);
        if (matched) {
          sameCollegePts = MATCH_WEIGHTS.same_college;
          reasons.push({
            kind: "college",
            text: `Both studied at ${matched}`,
            user_fact_id: fact.id ?? null,
            evidence: founder.education,
            weight: MATCH_WEIGHTS.same_college,
          });
          break;
        }
      }
    }
  }

  // 2. Same past company (25 pts max, awarded once)
  let samePastCompanyPts = 0;
  if ((founder.pastCompanies?.length ?? 0) > 0) {
    const founderCompMap = new Map<string, string>();
    for (const comp of founder.pastCompanies) {
      const key = normalizeCompanyKey(comp);
      if (key) founderCompMap.set(key, comp);
    }

    const companyFacts = matchableFacts.filter((f) => f.type === "company");
    for (const fact of companyFacts) {
      if (samePastCompanyPts > 0) break;
      const userKey = normalizeCompanyKey(fact.value);
      const matched = userKey ? founderCompMap.get(userKey) : undefined;
      if (matched) {
        samePastCompanyPts = MATCH_WEIGHTS.same_past_company;
        reasons.push({
          kind: "company",
          text: `Both worked at ${matched}`,
          user_fact_id: fact.id ?? null,
          evidence: matched,
          weight: MATCH_WEIGHTS.same_past_company,
        });
      }
    }
  }

  // 3. Skill overlap (4 per shared skill, cap 16)
  let skillOverlapPts = 0;
  if ((founder.skills?.length ?? 0) > 0) {
    const founderSkillMap = new Map<string, string>();
    for (const skill of founder.skills) {
      const key = normalizeSkillKey(skill);
      if (key && !founderSkillMap.has(key)) {
        founderSkillMap.set(key, skill);
      }
    }

    const matchedSkillKeys = new Set<string>();
    const skillFacts = matchableFacts.filter((f) => f.type === "skill");
    for (const fact of skillFacts) {
      const key = normalizeSkillKey(fact.value);
      if (!key || matchedSkillKeys.has(key)) continue;
      const founderSkill = founderSkillMap.get(key);
      if (founderSkill) {
        matchedSkillKeys.add(key);
        const displaySkill = canonicalizeSkill(fact.value);
        reasons.push({
          kind: "skill",
          text: `You both list ${displaySkill}`,
          user_fact_id: fact.id ?? null,
          evidence: founderSkill,
          weight: MATCH_WEIGHTS.skill_overlap,
        });
      }
    }
    skillOverlapPts = Math.min(
      MATCH_WEIGHTS.skill_overlap_cap,
      matchedSkillKeys.size * MATCH_WEIGHTS.skill_overlap
    );
  }

  // 4. Interest overlap (6 per shared interest, cap 18)
  let interestOverlapPts = 0;
  const interestFacts = matchableFacts.filter((f) => f.type === "interest");
  if ((founder.interests?.length ?? 0) > 0 && interestFacts.length > 0) {
    const matchedFounderIndices = new Set<number>();
    const matchedUserValues = new Set<string>();

    for (const fact of interestFacts) {
      const userNorm = normalizeComparable(fact.value);
      if (!userNorm || matchedUserValues.has(userNorm)) continue;

      for (let i = 0; i < founder.interests.length; i++) {
        if (matchedFounderIndices.has(i)) continue;
        const fInterest = founder.interests[i];
        if (interestsMatch(fact.value, fInterest)) {
          matchedFounderIndices.add(i);
          matchedUserValues.add(userNorm);
          reasons.push({
            kind: "interest",
            text: `Shared interest in ${fact.value}`,
            user_fact_id: fact.id ?? null,
            evidence: fInterest,
            weight: MATCH_WEIGHTS.interest_overlap,
          });
          break;
        }
      }
    }

    interestOverlapPts = Math.min(
      MATCH_WEIGHTS.interest_overlap_cap,
      matchedUserValues.size * MATCH_WEIGHTS.interest_overlap
    );
  }

  // 5. Sector match (7 pts max, awarded once)
  let sectorMatchPts = 0;
  if (startup.sector && interestFacts.length > 0) {
    for (const fact of interestFacts) {
      if (interestMatchesSector(fact.value, startup.sector)) {
        sectorMatchPts = MATCH_WEIGHTS.sector_match;
        reasons.push({
          kind: "sector",
          text: `Your interest in ${fact.value} aligns with ${startup.sector}`,
          user_fact_id: fact.id ?? null,
          evidence: startup.sector,
          weight: MATCH_WEIGHTS.sector_match,
        });
        break;
      }
    }
  }

  // 6. Same city (4 pts max, awarded once)
  let sameCityPts = 0;
  if (startup.city) {
    const canonicalStartupCity = normalizeCity(startup.city);
    if (canonicalStartupCity) {
      for (const fact of matchableFacts) {
        const factText = normalizeComparable(fact.value);
        const cityVariants = Object.entries(CITY_ALIASES)
          .filter(([, target]) => target === canonicalStartupCity)
          .map(([variant]) => variant);
        if (!cityVariants.includes(canonicalStartupCity)) {
          cityVariants.push(canonicalStartupCity);
        }
        const matchedCity = cityVariants.some((variant) =>
          phraseBoundaryMatch(factText, variant)
        );
        if (matchedCity) {
          sameCityPts = MATCH_WEIGHTS.same_city;
          reasons.push({
            kind: "city",
            text: `Both connected to ${startup.city}`,
            user_fact_id: fact.id ?? null,
            evidence: startup.city,
            weight: MATCH_WEIGHTS.same_city,
          });
          break;
        }
      }
    }
  }

  // 7. Semantic / lexical boost (0..15 minor boost)
  const rawSim = Math.max(0, Math.min(1, options.semanticSimilarity ?? 0));
  const similarityMode = options.similarityMode ?? "lexical";
  const semanticPts = Number(
    (rawSim * MATCH_WEIGHTS.semantic_similarity_max).toFixed(2)
  );

  // Sort reasons deterministically by weight descending
  reasons.sort((a, b) => {
    if (b.weight !== a.weight) return b.weight - a.weight;
    if (a.kind !== b.kind) return a.kind.localeCompare(b.kind);
    if (a.text !== b.text) return a.text.localeCompare(b.text);
    return a.evidence.localeCompare(b.evidence);
  });

  const rawScore = Number(
    (
      sameCollegePts +
      samePastCompanyPts +
      skillOverlapPts +
      interestOverlapPts +
      sameCityPts +
      sectorMatchPts +
      semanticPts
    ).toFixed(2)
  );

  const normalizedScore = Math.max(
    MATCH_SCORE_MIN,
    Math.min(
      MATCH_SCORE_MAX,
      Math.round((rawScore / MAX_RAW_MATCH_SCORE) * 100)
    )
  );

  return {
    score: normalizedScore,
    reasons,
    breakdown: {
      same_college: sameCollegePts,
      same_past_company: samePastCompanyPts,
      skill_overlap: skillOverlapPts,
      interest_overlap: interestOverlapPts,
      same_city: sameCityPts,
      sector_match: sectorMatchPts,
      semantic_similarity: semanticPts,
      semantic_raw: Number(rawSim.toFixed(4)),
      similarity_mode: similarityMode,
      raw_score: rawScore,
      normalized_score: normalizedScore,
    },
  };
}
