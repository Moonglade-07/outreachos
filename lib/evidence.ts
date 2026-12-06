import { and, asc, eq, ne } from "drizzle-orm";
import { db } from "../db/index.ts";
import {
  facts,
  founders,
  matches,
  startups,
  users,
  type MatchReason,
  type MatchReasonKind,
} from "../db/schema.ts";
import { scoreMatch } from "./match.ts";

export type EvidenceSide = "user" | "founder" | "startup";

export interface EvidenceItem {
  id: string;
  side: EvidenceSide;
  kind: string;
  text: string;
}

export interface SharedEvidencePair {
  kind: MatchReasonKind;
  reason: string;
  weight: number;
  userItem: EvidenceItem;
  founderItem: EvidenceItem;
}

export interface TopicEvidencePair {
  label: string;
  userItem: EvidenceItem | null;
  targetItem: EvidenceItem;
}

export interface EvidenceBundle {
  user: {
    id: number;
    name: string;
  };
  founder: {
    id: number;
    name: string;
    role: string | null;
  };
  startup: {
    id: number;
    name: string;
    sector: string | null;
    stage: string | null;
    city: string | null;
  };
  items: EvidenceItem[];
  shared: SharedEvidencePair[];
  topicFacts: TopicEvidencePair[];
  selectedItems: EvidenceItem[];
  noDirectOverlap: boolean;
  allowedNames: string[];
}

const TOPIC_STOPWORDS = new Set([
  "and",
  "or",
  "the",
  "for",
  "in",
  "of",
  "with",
  "to",
  "on",
  "at",
  "by",
  "from",
  "using",
  "building",
  "early",
  "stage",
  "real",
  "time",
  "system",
  "systems",
  "tools",
  "platform",
  "infrastructure",
]);

function tokenizeTopicWords(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2 && !TOPIC_STOPWORDS.has(token));

  const expanded = new Set<string>(tokens);
  for (const token of tokens) {
    if (token.endsWith("tech") && token.length > 4) {
      expanded.add(token.slice(0, -4));
    }
    if (token.endsWith("s") && token.length > 4) {
      expanded.add(token.slice(0, -1));
    }
  }
  return expanded;
}

function countTokenOverlap(a: string, b: string): number {
  const aTokens = tokenizeTopicWords(a);
  const bTokens = tokenizeTopicWords(b);
  let overlap = 0;
  aTokens.forEach((token) => {
    if (bTokens.has(token)) {
      overlap += 1;
    }
  });
  return overlap;
}

export function buildAllowedNames(
  userName: string,
  founderName: string,
  startupName: string
): string[] {
  const names = new Set<string>();
  for (const raw of [userName, founderName, startupName]) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    names.add(trimmed);
    for (const part of trimmed.split(/\s+/)) {
      const cleaned = part.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, "");
      if (cleaned.length >= 2) {
        names.add(cleaned);
      }
    }
  }
  return Array.from(names);
}

function findMatchingItem(
  items: EvidenceItem[],
  side: EvidenceSide,
  kind: string,
  evidenceText: string
): EvidenceItem | undefined {
  const needle = evidenceText.trim().toLowerCase();
  const candidates = items.filter(
    (item) => item.side === side && item.kind === kind
  );
  if (candidates.length === 0) return undefined;

  const exact = candidates.find(
    (item) => item.text.trim().toLowerCase() === needle
  );
  if (exact) return exact;

  const partial = candidates.find((item) => {
    const hay = item.text.trim().toLowerCase();
    return hay.includes(needle) || needle.includes(hay);
  });
  return partial ?? candidates[0];
}

function resolveTargetItemForReason(
  items: EvidenceItem[],
  reason: MatchReason
): EvidenceItem | undefined {
  switch (reason.kind) {
    case "college":
      return findMatchingItem(items, "founder", "education", reason.evidence);
    case "company":
      return findMatchingItem(items, "founder", "past_company", reason.evidence);
    case "skill":
      return findMatchingItem(items, "founder", "skill", reason.evidence);
    case "interest":
      return findMatchingItem(items, "founder", "interest", reason.evidence);
    case "sector":
      return items.find((item) => item.side === "startup" && item.kind === "sector");
    case "city":
      return items.find((item) => item.side === "startup" && item.kind === "city");
    default:
      return undefined;
  }
}

export function buildEvidence(
  userId: number,
  founderId: number
): EvidenceBundle {
  const userRow = db
    .select({
      id: users.id,
      name: users.name,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
    .all()[0];

  if (!userRow) {
    throw new Error(`User ${userId} not found.`);
  }

  const userFactRows = db
    .select({
      id: facts.id,
      type: facts.type,
      value: facts.value,
    })
    .from(facts)
    .where(and(eq(facts.userId, userId), ne(facts.type, "coursework")))
    .orderBy(asc(facts.id))
    .all();

  const row = db
    .select({
      founderId: founders.id,
      founderName: founders.name,
      founderRole: founders.role,
      founderBio: founders.bio,
      founderEducation: founders.education,
      founderPastCompanies: founders.pastCompanies,
      founderSkills: founders.skills,
      founderInterests: founders.interests,
      startupId: startups.id,
      startupName: startups.name,
      startupSector: startups.sector,
      startupStage: startups.stage,
      startupCity: startups.city,
      startupWhyGood: startups.whyGood,
      matchScore: matches.score,
      matchReasons: matches.reasons,
    })
    .from(founders)
    .innerJoin(startups, eq(founders.startupId, startups.id))
    .leftJoin(
      matches,
      and(eq(matches.founderId, founders.id), eq(matches.userId, userId))
    )
    .where(eq(founders.id, founderId))
    .limit(1)
    .all()[0];

  if (!row) {
    throw new Error(`Founder ${founderId} not found.`);
  }

  const items: EvidenceItem[] = [];

  for (const fact of userFactRows) {
    if (!fact.value.trim()) continue;
    items.push({
      id: `u:${fact.id}`,
      side: "user",
      kind: fact.type,
      text: fact.value.trim(),
    });
  }

  if (row.founderEducation?.trim()) {
    items.push({
      id: `f:${row.founderId}:education:0`,
      side: "founder",
      kind: "education",
      text: row.founderEducation.trim(),
    });
  }

  (row.founderPastCompanies ?? []).forEach((company, index) => {
    const trimmed = company.trim();
    if (!trimmed) return;
    items.push({
      id: `f:${row.founderId}:past_company:${index}`,
      side: "founder",
      kind: "past_company",
      text: trimmed,
    });
  });

  (row.founderSkills ?? []).forEach((skill, index) => {
    const trimmed = skill.trim();
    if (!trimmed) return;
    items.push({
      id: `f:${row.founderId}:skill:${index}`,
      side: "founder",
      kind: "skill",
      text: trimmed,
    });
  });

  (row.founderInterests ?? []).forEach((interest, index) => {
    const trimmed = interest.trim();
    if (!trimmed) return;
    items.push({
      id: `f:${row.founderId}:interest:${index}`,
      side: "founder",
      kind: "interest",
      text: trimmed,
    });
  });

  if (row.founderBio?.trim()) {
    items.push({
      id: `f:${row.founderId}:bio:0`,
      side: "founder",
      kind: "bio",
      text: row.founderBio.trim(),
    });
  }

  if (row.startupName.trim()) {
    items.push({
      id: `s:${row.startupId}:name`,
      side: "startup",
      kind: "name",
      text: row.startupName.trim(),
    });
  }

  if (row.startupSector?.trim()) {
    items.push({
      id: `s:${row.startupId}:sector`,
      side: "startup",
      kind: "sector",
      text: row.startupSector.trim(),
    });
  }

  if (row.startupStage?.trim()) {
    items.push({
      id: `s:${row.startupId}:stage`,
      side: "startup",
      kind: "stage",
      text: row.startupStage.trim(),
    });
  }

  if (row.startupCity?.trim()) {
    items.push({
      id: `s:${row.startupId}:city`,
      side: "startup",
      kind: "city",
      text: row.startupCity.trim(),
    });
  }

  if (row.startupWhyGood?.trim()) {
    items.push({
      id: `s:${row.startupId}:why_good`,
      side: "startup",
      kind: "why_good",
      text: row.startupWhyGood.trim(),
    });
  }

  const itemById = new Map<string, EvidenceItem>(
    items.map((item) => [item.id, item])
  );

  const storedReasons = row.matchScore !== null ? (row.matchReasons ?? []) : null;
  const hasStaleFactRef =
    storedReasons !== null &&
    storedReasons.some(
      (reason) =>
        reason.user_fact_id !== null &&
        !itemById.has(`u:${reason.user_fact_id}`)
    );

  const reasons: MatchReason[] =
    storedReasons !== null && !hasStaleFactRef
      ? [...storedReasons]
      : scoreMatch(
          userFactRows,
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
          }
        ).reasons;

  reasons.sort((a, b) => {
    if (b.weight !== a.weight) return b.weight - a.weight;
    return a.text.localeCompare(b.text);
  });

  const shared: SharedEvidencePair[] = [];
  const seenPairs = new Set<string>();

  for (const reason of reasons) {
    if (shared.length >= 3) break;
    if (reason.user_fact_id === null) continue;
    const userItem = itemById.get(`u:${reason.user_fact_id}`);
    const founderItem = resolveTargetItemForReason(items, reason);
    if (!userItem || !founderItem) continue;

    const pairKey = `${userItem.id}->${founderItem.id}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);

    shared.push({
      kind: reason.kind,
      reason: reason.text,
      weight: reason.weight,
      userItem,
      founderItem,
    });
  }

  const noDirectOverlap = shared.length === 0;
  const topicFacts: TopicEvidencePair[] = [];

  if (noDirectOverlap) {
    const topicTargets = items.filter(
      (item) =>
        (item.side === "founder" && item.kind === "interest") ||
        (item.side === "startup" && item.kind === "sector")
    );
    const userCandidates = items.filter(
      (item) =>
        item.side === "user" &&
        (item.kind === "interest" ||
          item.kind === "skill" ||
          item.kind === "project")
    );

    const scoredTopics: Array<{
      overlap: number;
      targetItem: EvidenceItem;
      userItem: EvidenceItem | null;
      priority: number;
    }> = [];

    for (const targetItem of topicTargets) {
      let bestUser: EvidenceItem | null = null;
      let bestOverlap = 0;

      for (const userItem of userCandidates) {
        const overlap = countTokenOverlap(userItem.text, targetItem.text);
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          bestUser = userItem;
        }
      }

      if (!bestUser && userCandidates.length > 0) {
        bestUser =
          userCandidates.find((item) => item.kind === "interest") ??
          userCandidates.find((item) => item.kind === "skill") ??
          userCandidates[0];
      }

      scoredTopics.push({
        overlap: bestOverlap,
        targetItem,
        userItem: bestUser,
        priority: targetItem.side === "founder" ? 2 : 1,
      });
    }

    scoredTopics.sort((a, b) => {
      if (b.overlap !== a.overlap) return b.overlap - a.overlap;
      return b.priority - a.priority;
    });

    for (const entry of scoredTopics.slice(0, 2)) {
      topicFacts.push({
        label:
          entry.targetItem.side === "founder"
            ? "Founder focus area"
            : "Startup sector",
        userItem: entry.userItem,
        targetItem: entry.targetItem,
      });
    }
  }

  const selectedMap = new Map<string, EvidenceItem>();
  if (shared.length > 0) {
    for (const pair of shared) {
      selectedMap.set(pair.userItem.id, pair.userItem);
      selectedMap.set(pair.founderItem.id, pair.founderItem);
    }
    const sectorItem = items.find(
      (item) => item.side === "startup" && item.kind === "sector"
    );
    const whyGoodItem = items.find(
      (item) => item.side === "startup" && item.kind === "why_good"
    );
    if (sectorItem) selectedMap.set(sectorItem.id, sectorItem);
    if (whyGoodItem) selectedMap.set(whyGoodItem.id, whyGoodItem);
    const userLeadBg = items.find(
      (item) =>
        item.side === "user" &&
        (item.kind === "education" ||
          item.kind === "company" ||
          item.kind === "interest")
    );
    if (userLeadBg) selectedMap.set(userLeadBg.id, userLeadBg);
  } else {
    for (const topic of topicFacts) {
      if (topic.userItem) {
        selectedMap.set(topic.userItem.id, topic.userItem);
      }
      selectedMap.set(topic.targetItem.id, topic.targetItem);
    }
    const sectorItem = items.find(
      (item) => item.side === "startup" && item.kind === "sector"
    );
    const whyGoodItem = items.find(
      (item) => item.side === "startup" && item.kind === "why_good"
    );
    if (sectorItem) selectedMap.set(sectorItem.id, sectorItem);
    if (whyGoodItem) selectedMap.set(whyGoodItem.id, whyGoodItem);

    const userEduOrCompany = items.find(
      (item) =>
        item.side === "user" &&
        (item.kind === "education" || item.kind === "company")
    );
    const userSkills = items
      .filter((item) => item.side === "user" && item.kind === "skill")
      .slice(0, 2);
    if (userEduOrCompany) {
      selectedMap.set(userEduOrCompany.id, userEduOrCompany);
    }
    for (const skill of userSkills) {
      selectedMap.set(skill.id, skill);
    }

    // Fallback if neither founder interests nor startup sector exists
    if (selectedMap.size === 0) {
      const fallbackUser = items.find((item) => item.side === "user");
      const fallbackStartup = items.find((item) => item.side === "startup");
      if (fallbackUser) selectedMap.set(fallbackUser.id, fallbackUser);
      if (fallbackStartup) selectedMap.set(fallbackStartup.id, fallbackStartup);
    }
  }

  return {
    user: {
      id: userRow.id,
      name: userRow.name,
    },
    founder: {
      id: row.founderId,
      name: row.founderName,
      role: row.founderRole,
    },
    startup: {
      id: row.startupId,
      name: row.startupName,
      sector: row.startupSector,
      stage: row.startupStage,
      city: row.startupCity,
    },
    items,
    shared,
    topicFacts,
    selectedItems: Array.from(selectedMap.values()),
    noDirectOverlap,
    allowedNames: buildAllowedNames(
      userRow.name,
      row.founderName,
      row.startupName
    ),
  };
}
