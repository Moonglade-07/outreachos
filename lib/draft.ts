import { and, desc, eq } from "drizzle-orm";
import { db } from "../db/index.ts";
import { drafts, outreach, type DraftStoredPayload } from "../db/schema.ts";
import { checkDraft } from "./claim-guard.ts";
import { OLLAMA_MODEL, OLLAMA_URL, isLocalModelDisabled } from "./config.ts";
import {
  formatDraftBody,
  structuredDraftSchema,
  type ClaimFlag,
  type DraftGenerationMethod,
  type DraftSentence,
  type DraftTone,
  type EvidenceRef,
  type StructuredDraft,
} from "./draft-types.ts";
import {
  buildAllowedNames,
  buildEvidence,
  type EvidenceBundle,
  type EvidenceItem,
  type SharedEvidencePair,
} from "./evidence.ts";
import { fetchWithTimeout } from "./http.ts";

export const OLLAMA_DRAFT_TIMEOUT_MS = 60_000;

export type DraftRequestedMode = "template" | "ollama";

export interface GenerateDraftOptions {
  userId: number;
  founderId: number;
  tone: DraftTone;
  mode?: DraftRequestedMode;
  followup?: boolean;
  userName?: string;
  ollamaUrl?: string;
  model?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onToken?: (token: string) => void;
  onStatus?: (status: string) => void;
}

export interface GenerateDraftResult {
  draftId: number;
  draft: StructuredDraft;
  body: string;
  flags: ClaimFlag[];
  method: DraftGenerationMethod;
  fallbackReason: string | null;
  evidence_used: EvidenceItem[];
  all_evidence: EvidenceItem[];
  allowedNames: string[];
  durationMs: number;
  noDirectOverlap: boolean;
  tone: DraftTone;
  isFollowup: boolean;
}

export async function isLocalModelAvailable(
  ollamaUrl: string = OLLAMA_URL
): Promise<boolean> {
  if (
    isLocalModelDisabled() ||
    ollamaUrl.trim().toLowerCase() === "off" ||
    ollamaUrl.trim().toLowerCase() === "none"
  ) {
    return false;
  }

  try {
    const endpoint = `${ollamaUrl.replace(/\/+$/, "")}/api/tags`;
    const response = await fetchWithTimeout(endpoint, { method: "GET" }, 800);
    return response.ok;
  } catch {
    return false;
  }
}

function buildSharedPairSentence(
  pair: SharedEvidencePair,
  tone: DraftTone
): DraftSentence | null {
  const userText = pair.userItem.text.trim();
  const ids = [pair.userItem.id, pair.founderItem.id];

  switch (pair.kind) {
    case "college":
      return {
        text:
          tone === "short"
            ? `We both studied at ${userText}.`
            : `I noticed we both studied at ${userText}.`,
        kind: "claim",
        evidence_ids: ids,
      };
    case "company":
      return {
        text:
          tone === "short"
            ? `We both worked at ${userText}.`
            : `I saw that we both worked at ${userText}.`,
        kind: "claim",
        evidence_ids: ids,
      };
    case "skill":
      return {
        text: `We both work with ${userText}.`,
        kind: "claim",
        evidence_ids: ids,
      };
    case "interest":
      return {
        text: `We share an interest in ${userText}.`,
        kind: "claim",
        evidence_ids: ids,
      };
    default:
      // Sector and city are handled cleanly in separate startup and user sentences
      return null;
  }
}

function buildRemainingUserSentence(
  context: EvidenceBundle,
  usedUserIds: Set<string>,
  tone: DraftTone,
  selectedOnly = false
): DraftSentence | null {
  const pool = selectedOnly ? context.selectedItems : context.items;
  const remaining = pool.filter(
    (item) => item.side === "user" && !usedUserIds.has(item.id)
  );
  const eduItem = remaining.find((item) => item.kind === "education");
  const companyItem = remaining.find((item) => item.kind === "company");
  const interestItem = remaining.find((item) => item.kind === "interest");
  const skillItem = remaining.find((item) => item.kind === "skill");

  const picked: EvidenceItem[] = [];
  const clauses: string[] = [];

  if (eduItem) {
    picked.push(eduItem);
    clauses.push(`am studying at ${eduItem.text.trim()}`);
  } else if (companyItem) {
    picked.push(companyItem);
    clauses.push(`worked at ${companyItem.text.trim()}`);
  }

  if (interestItem) {
    picked.push(interestItem);
    clauses.push(`explore ${interestItem.text.trim()}`);
  } else if (skillItem && picked.length < 2) {
    picked.push(skillItem);
    clauses.push(`work with ${skillItem.text.trim()}`);
  }

  if (picked.length === 0) {
    if (selectedOnly) {
      return null;
    }
    return {
      text: "I am looking for a summer software engineering internship.",
      kind: "neutral",
      evidence_ids: [],
    };
  }

  if (tone === "formal") {
    return {
      text: `I ${clauses.join(" and ")}, and I am looking for a summer engineering internship.`,
      kind: "claim",
      evidence_ids: picked.map((i) => i.id),
    };
  }

  return {
    text: `I ${clauses.join(" and ")}, and I am seeking a software engineering internship.`,
    kind: "claim",
    evidence_ids: picked.map((i) => i.id),
  };
}

function buildStartupContextSentence(
  context: EvidenceBundle,
  startupName: string,
  tone: DraftTone,
  selectedOnly = false
): DraftSentence | null {
  const pool = selectedOnly ? context.selectedItems : context.items;
  const sectorItem = pool.find(
    (item) => item.side === "startup" && item.kind === "sector"
  );
  const whyGoodItem = pool.find(
    (item) => item.side === "startup" && item.kind === "why_good"
  );
  const cityItem = pool.find(
    (item) => item.side === "startup" && item.kind === "city"
  );

  if (sectorItem && whyGoodItem) {
    const snippet = pickConcreteWhyGoodClause(whyGoodItem.text);
    const verbPhrase = /^builds\b/i.test(snippet)
      ? `${startupName} works in ${sectorItem.text.trim()} and ${snippet}.`
      : tone === "short"
        ? `${startupName} focuses on ${sectorItem.text.trim()}, specifically ${snippet}.`
        : `${startupName} builds in ${sectorItem.text.trim()}, notably ${snippet}.`;
    return {
      text: verbPhrase,
      kind: "claim",
      evidence_ids: [sectorItem.id, whyGoodItem.id],
    };
  }

  if (sectorItem && cityItem) {
    return {
      text: `${startupName} focuses on ${sectorItem.text.trim()} in ${cityItem.text.trim()}.`,
      kind: "claim",
      evidence_ids: [sectorItem.id, cityItem.id],
    };
  }

  if (sectorItem) {
    return {
      text: `${startupName} focuses on ${sectorItem.text.trim()}.`,
      kind: "claim",
      evidence_ids: [sectorItem.id],
    };
  }

  if (whyGoodItem) {
    return {
      text: `${startupName} builds ${pickConcreteWhyGoodClause(whyGoodItem.text)}.`,
      kind: "claim",
      evidence_ids: [whyGoodItem.id],
    };
  }

  return null;
}

function pickConcreteWhyGoodClause(rawWhyGood: string): string {
  const parts = rawWhyGood
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  const usable = parts.filter(
    (part) =>
      !/headcount|sources conflict|team size sources|^~?\d+\s+people\b|^lean team\b/i.test(
        part
      )
  );
  const candidates = usable.length > 0 ? usable : parts;

  const productClause = candidates.find(
    (part) =>
      part.length >= 16 &&
      !/^(?:YC\s|Series\s|\$[\d.]+[MB]|founded\s+\d{4}|founders\s|offices\s)/i.test(
        part
      ) &&
      !/\bled by\b/i.test(part)
  );

  const chosen = (productClause ?? candidates[0] ?? rawWhyGood).trim();
  return chosen.replace(/[.;,]+$/, "");
}

function buildNoOverlapSentences(
  context: EvidenceBundle,
  startupName: string,
  tone: DraftTone
): DraftSentence[] {
  const sectorItem = context.items.find(
    (item) => item.side === "startup" && item.kind === "sector"
  );
  const whyGoodItem = context.items.find(
    (item) => item.side === "startup" && item.kind === "why_good"
  );
  const founderTopic = context.topicFacts.find(
    (t) => t.targetItem.side === "founder"
  )?.targetItem;

  const sentences: DraftSentence[] = [];
  const concreteTargetItem = whyGoodItem ?? founderTopic ?? sectorItem;
  const concreteSnippet = whyGoodItem
    ? pickConcreteWhyGoodClause(whyGoodItem.text)
    : founderTopic
      ? founderTopic.text.trim()
      : sectorItem
        ? sectorItem.text.trim()
        : "";

  if (sectorItem && concreteTargetItem && concreteTargetItem.id !== sectorItem.id) {
    const ids = [sectorItem.id, concreteTargetItem.id];
    sentences.push({
      text:
        tone === "short"
          ? `Looking at ${sectorItem.text.trim()} teams brought up ${startupName} for ${concreteSnippet}.`
          : `While looking at startups in ${sectorItem.text.trim()}, ${startupName} came up for ${concreteSnippet}.`,
      kind: "claim",
      evidence_ids: ids,
    });
  } else if (concreteTargetItem && concreteSnippet) {
    sentences.push({
      text: `While looking at startups in ${concreteSnippet}, ${startupName} came onto the radar.`,
      kind: "claim",
      evidence_ids: [concreteTargetItem.id],
    });
  } else {
    sentences.push({
      text: `${startupName} stood out while researching early-stage engineering teams.`,
      kind: "neutral",
      evidence_ids: [],
    });
  }

  // First-person internship sentence built strictly from user-side u: facts
  const userItems = context.items.filter((item) => item.side === "user");
  const eduItem = userItems.find((item) => item.kind === "education");
  const companyItem = userItems.find((item) => item.kind === "company");
  const leadBg = eduItem ?? companyItem;
  const skills = userItems
    .filter((item) => item.kind === "skill")
    .slice(0, tone === "short" ? 1 : 2);
  const fallbackUser =
    leadBg ??
    skills[0] ??
    userItems.find(
      (item) => item.kind === "interest" || item.kind === "project"
    ) ??
    userItems[0];

  const userIds: string[] = [];
  const clauses: string[] = [];

  if (leadBg) {
    userIds.push(leadBg.id);
    clauses.push(
      leadBg.kind === "education"
        ? `am studying at ${leadBg.text.trim()}`
        : `worked at ${leadBg.text.trim()}`
    );
  }
  if (skills.length > 0) {
    for (const skill of skills) userIds.push(skill.id);
    const skillList = skills.map((s) => s.text.trim()).join(" and ");
    clauses.push(`work with ${skillList}`);
  } else if (fallbackUser && !userIds.includes(fallbackUser.id)) {
    userIds.push(fallbackUser.id);
    clauses.push(
      fallbackUser.kind === "interest"
        ? `explore ${fallbackUser.text.trim()}`
        : `built ${fallbackUser.text.trim()}`
    );
  }

  if (userIds.length > 0) {
    sentences.push({
      text: `I ${clauses.join(" and ")}, and I am looking for a software engineering internship.`,
      kind: "claim",
      evidence_ids: userIds,
    });
  } else {
    sentences.push({
      text: "I am looking for a summer engineering internship.",
      kind: "neutral",
      evidence_ids: [],
    });
  }

  return sentences;
}

export function buildTemplateDraft(
  context: EvidenceBundle,
  tone: DraftTone,
  userName?: string
): StructuredDraft {
  const cleanUserName =
    userName?.trim() || context.user.name.trim() || "Student";
  const founderFirstName =
    context.founder.name.trim().split(/\s+/)[0] || context.founder.name.trim();
  const startupName = context.startup.name.trim();

  const greetingText =
    tone === "formal"
      ? `Hello ${founderFirstName},`
      : `Hi ${founderFirstName},`;

  const subject =
    tone === "formal"
      ? `Internship advice inquiry — ${startupName}`
      : tone === "casual"
        ? `Quick note about ${startupName}`
        : `Quick question about ${startupName}`;

  const sentences: DraftSentence[] = [
    {
      text: greetingText,
      kind: "neutral",
      evidence_ids: [],
    },
  ];

  if (context.shared.length > 0) {
    const sharedPersonPairs = context.shared.filter(
      (pair) => pair.kind !== "sector" && pair.kind !== "city"
    );
    const pairLimit = tone === "short" ? 2 : 3;
    const pickedPairs = sharedPersonPairs.slice(0, pairLimit);
    const usedUserIds = new Set<string>();

    for (const pair of pickedPairs) {
      const sentence = buildSharedPairSentence(pair, tone);
      if (sentence) {
        sentences.push(sentence);
        usedUserIds.add(pair.userItem.id);
      }
    }

    const userSentence = buildRemainingUserSentence(context, usedUserIds, tone);
    if (userSentence) {
      sentences.push(userSentence);
    }

    const startupSentence = buildStartupContextSentence(
      context,
      startupName,
      tone
    );
    if (startupSentence) {
      sentences.push(startupSentence);
    }

    if (tone === "formal") {
      sentences.push({
        text: `Would appreciate learning how early engineering teams at ${startupName} mentor summer interns.`,
        kind: "neutral",
        evidence_ids: [],
      });
    }
  } else {
    sentences.push(...buildNoOverlapSentences(context, startupName, tone));
  }

  const askText =
    tone === "formal"
      ? `Would you be open to a 15-minute chat for brief advice on internships at ${startupName}?`
      : tone === "casual"
        ? `Would you have time for a quick 15-minute chat or sharing brief advice on internships at ${startupName}?`
        : `Could you spare 15 minutes for a quick chat or advice on internships at ${startupName}?`;

  const signOffSentence: DraftSentence = {
    text:
      tone === "formal"
        ? `Thank you for your time.\nSincerely,\n${cleanUserName}`
        : `Thanks,\n${cleanUserName}`,
    kind: "neutral",
    evidence_ids: [],
  };

  // Ensure minimum 60 words even on minimal-fact founders while staying strictly grounded & under 110 words
  const previewWords = formatDraftBody([
    ...sentences,
    { text: askText, kind: "neutral", evidence_ids: [] },
    signOffSentence,
  ])
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;

  if (previewWords < 60) {
    sentences.push({
      text: `Learning how the engineering team at ${startupName} works would be very helpful for planning my next step.`,
      kind: "neutral",
      evidence_ids: [],
    });
  }

  sentences.push({
    text: askText,
    kind: "neutral",
    evidence_ids: [],
  });

  sentences.push(signOffSentence);

  return {
    subject,
    sentences,
  };
}

/**
 * Restrict an evidence bundle strictly to the evidence IDs cited by an earlier draft
 * so follow-ups never introduce facts that were not part of the original note.
 */
export function restrictEvidenceBundle(
  context: EvidenceBundle,
  allowedEvidence: EvidenceRef[]
): EvidenceBundle {
  const allowedIds = new Set(allowedEvidence.map((item) => item.id));
  const liveById = new Map(context.items.map((item) => [item.id, item]));

  const keptItems: EvidenceItem[] = [];
  for (const ref of allowedEvidence) {
    const live = liveById.get(ref.id);
    if (live) {
      keptItems.push(live);
    } else {
      keptItems.push({ ...ref });
    }
  }

  const keptShared = context.shared.filter(
    (pair) =>
      allowedIds.has(pair.userItem.id) && allowedIds.has(pair.founderItem.id)
  );
  const keptTopicFacts = context.topicFacts.filter(
    (topic) =>
      allowedIds.has(topic.targetItem.id) &&
      (!topic.userItem || allowedIds.has(topic.userItem.id))
  );

  return {
    ...context,
    items: keptItems,
    selectedItems: keptItems,
    shared: keptShared,
    topicFacts: keptTopicFacts,
    noDirectOverlap: keptShared.length === 0,
  };
}

function buildFollowupSharedSentence(pair: SharedEvidencePair): DraftSentence | null {
  const userText = pair.userItem.text.trim();
  const ids = [pair.userItem.id, pair.founderItem.id];

  switch (pair.kind) {
    case "college":
      return {
        text: `I originally reached out because we both studied at ${userText}.`,
        kind: "claim",
        evidence_ids: ids,
      };
    case "company":
      return {
        text: `I originally reached out because we both worked at ${userText}.`,
        kind: "claim",
        evidence_ids: ids,
      };
    case "skill":
      return {
        text: `I originally reached out since we both work with ${userText}.`,
        kind: "claim",
        evidence_ids: ids,
      };
    case "interest":
      return {
        text: `We share an interest in ${userText}, which prompted my original note.`,
        kind: "claim",
        evidence_ids: ids,
      };
    default:
      return null;
  }
}

export function buildFollowupTemplateDraft(
  context: EvidenceBundle,
  tone: DraftTone,
  userName?: string,
  originalSubject?: string
): StructuredDraft {
  const cleanUserName =
    userName?.trim() || context.user.name.trim() || "Student";
  const founderFirstName =
    context.founder.name.trim().split(/\s+/)[0] || context.founder.name.trim();
  const startupName = context.startup.name.trim();

  const greetingText =
    tone === "formal"
      ? `Hello ${founderFirstName},`
      : `Hi ${founderFirstName},`;

  const cleanOrigSubj = originalSubject?.trim();
  const subject = cleanOrigSubj
    ? /^re:\s*/i.test(cleanOrigSubj)
      ? cleanOrigSubj
      : `Re: ${cleanOrigSubj}`
    : tone === "formal"
      ? `Re: Internship advice inquiry — ${startupName}`
      : `Re: Quick note about ${startupName}`;

  const timingText =
    tone === "formal"
      ? "I wanted to follow up politely on the note I sent about a week ago."
      : tone === "casual"
        ? "Following up briefly on the note I sent about a week ago."
        : "Following up on my note from about a week ago.";

  const sentences: DraftSentence[] = [
    {
      text: greetingText,
      kind: "neutral",
      evidence_ids: [],
    },
    {
      text: timingText,
      kind: "neutral",
      evidence_ids: [],
    },
  ];

  // Reference at most one concise reminder strictly from the original draft's evidence
  const sharedPersonPair = context.shared.find(
    (pair) => pair.kind !== "sector" && pair.kind !== "city"
  );
  let anchorSentence: DraftSentence | null = sharedPersonPair
    ? buildFollowupSharedSentence(sharedPersonPair)
    : null;

  if (!anchorSentence) {
    anchorSentence = buildStartupContextSentence(context, startupName, tone, true);
  }
  if (!anchorSentence) {
    anchorSentence = buildRemainingUserSentence(context, new Set(), tone, true);
  }
  if (!anchorSentence) {
    const founderOrTopicItem = context.selectedItems.find(
      (item) => item.side !== "user"
    );
    if (founderOrTopicItem) {
      anchorSentence = {
        text: `I originally reached out around ${founderOrTopicItem.text.trim()} at ${startupName}.`,
        kind: "claim",
        evidence_ids: [founderOrTopicItem.id],
      };
    }
  }
  if (anchorSentence) {
    sentences.push(anchorSentence);
  }

  const askText =
    tone === "formal"
      ? `If your schedule allows, would you still be open to a brief 15-minute chat about internships at ${startupName}?`
      : tone === "casual"
        ? `No pressure at all — if you have a spare moment, would you still be open to a 15-minute chat about internships at ${startupName}?`
        : `If you have a spare moment, would you be open to a quick 15-minute chat about internships at ${startupName}?`;

  sentences.push({
    text: askText,
    kind: "neutral",
    evidence_ids: [],
  });

  sentences.push({
    text:
      tone === "formal"
        ? `Thank you for your time.\nSincerely,\n${cleanUserName}`
        : `Thanks,\n${cleanUserName}`,
    kind: "neutral",
    evidence_ids: [],
  });

  return {
    subject,
    sentences,
  };
}

function buildDraftPrompt(
  context: EvidenceBundle,
  tone: DraftTone,
  userName: string,
  corrections?: string,
  followupInfo?: { isFollowup: boolean; originalSubject?: string }
): string {
  const wordTarget = tone === "short" ? "50-70 words" : "90-120 words";
  const founderFirstName =
    context.founder.name.trim().split(/\s+/)[0] || context.founder.name.trim();
  const senderFacts = context.selectedItems.filter((i) => i.side === "user");
  const targetFacts = context.selectedItems.filter((i) => i.side !== "user");

  const senderLines = senderFacts
    .map((item) => `- [${item.id}] (${item.kind}): ${item.text}`)
    .join("\n");
  const targetLines = targetFacts
    .map((item) => `- [${item.id}] (${item.side} ${item.kind}): ${item.text}`)
    .join("\n");

  const overlapNote = context.noDirectOverlap
    ? "No direct college/company/skill overlap exists; frame the note honestly around the given startup/topic facts without claiming aligned interests."
    : "Highlight the strongest shared background facts first, keeping sender facts in first-person sentences and recipient facts in second/third-person sentences.";

  const correctionSection = corrections
    ? `\nCORRECTIONS REQUIRED FROM CLAIM GUARD (fix every issue below):\n${corrections}\n`
    : "";

  const followupRule = followupInfo?.isFollowup
    ? `\n9. This is a SHORT follow-up nudge sent about a week after an initial note (original subject: "${followupInfo.originalSubject ?? `Quick note about ${context.startup.name}`}"). Use Re: in subject, mention it is a follow-up from about a week ago without assuming the founder read or opened your first message, and cite ONLY the listed evidence IDs.`
    : "";

  return [
    "Write a cold internship outreach email as ONE valid JSON object matching this exact schema (output ONLY raw JSON, no duplicate keys):",
    `{"subject":"Quick note about ${context.startup.name}","sentences":[{"text":"Hi ${founderFirstName},","kind":"neutral","evidence_ids":[]},{"text":"First-person factual sentence about SENDER citing ONLY u: IDs.","kind":"claim","evidence_ids":["u:..."]},{"text":"Second/third-person sentence about RECIPIENT or ${context.startup.name} citing ONLY f:/s: IDs.","kind":"claim","evidence_ids":["f:...","s:..."]},{"text":"Would you be open to a 15-minute chat for advice on internships?","kind":"neutral","evidence_ids":[]},{"text":"Thanks,\\n${userName}","kind":"neutral","evidence_ids":[]}]}`,
    "",
    "Roles (CRITICAL — NEVER confuse these two names):",
    `RECIPIENT: ${founderFirstName} (Founder of ${context.startup.name})`,
    `SENDER: ${userName} (Student writing the email)`,
    "",
    `IMPORTANT: ALWAYS greet RECIPIENT ("Hi ${founderFirstName}," or "Hello ${founderFirstName},"). NEVER greet or address SENDER (${userName}) in sentence 0.`,
    "",
    `Sender facts for ${userName} (ONLY cite these in first-person "I"/"my" sentences):`,
    senderLines || "- (none)",
    "",
    `Recipient/Startup facts for ${founderFirstName} / ${context.startup.name} (ONLY cite these in second/third-person sentences):`,
    targetLines || "- (none)",
    "",
    "Rules:",
    `1. Tone: ${tone}. Target body length: ${wordTarget}. Write subjects in sentence case.`,
    `2. ${overlapNote}`,
    `3. Sentence 0 MUST be strictly "Hi ${founderFirstName}," or "Hello ${founderFirstName},". Put ONE short sentence per element in sentences[].`,
    '4. Every factual sentence MUST have "kind": "claim" and copy exact full IDs from above into "evidence_ids".',
    '5. First-person sentences ("I", "my", "me") MUST ONLY cite u: IDs and ONLY use user facts. Second-person ("you", "your") MUST ONLY cite f:/s: IDs.',
    '6. Never state a shared company/skill belongs only to the startup ("<Startup> has a strong background in...").',
    `7. "neutral" sentences ("evidence_ids": []) are strictly greeting, one 15-minute chat ask, thanks, or sign-off with "${userName}".`,
    '8. NO invented entities/numbers, NO flattery ("amazing", "leading", "world-class", "revolutionary"), NO fake prior relationship.',
    followupRule,
    correctionSection,
  ]
    .filter((line) => line !== undefined && line !== "")
    .join("\n");
}

function parseModelDraftJson(rawText: string): StructuredDraft | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const candidates = [trimmed];
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      const validated = structuredDraftSchema.safeParse(parsed);
      if (validated.success) {
        return validated.data;
      }
    } catch {
      // Try extracted JSON block next
    }
  }

  return null;
}

interface OllamaCallOutcome {
  reachable: boolean;
  rawText: string;
}

async function callOllamaGenerate(options: {
  ollamaUrl: string;
  model: string;
  prompt: string;
  timeoutMs: number;
  signal?: AbortSignal;
  onToken?: (token: string) => void;
}): Promise<OllamaCallOutcome> {
  const endpoint = `${options.ollamaUrl.replace(/\/+$/, "")}/api/generate`;
  const useStream = Boolean(options.onToken);

  const callController = new AbortController();
  const onExternalAbort = () => callController.abort(options.signal?.reason);
  if (options.signal) {
    if (options.signal.aborted) {
      callController.abort(options.signal.reason);
    } else {
      options.signal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  let timedOut = false;
  const fullCallTimer = setTimeout(() => {
    timedOut = true;
    callController.abort(new Error(`Ollama draft timed out after ${options.timeoutMs}ms`));
  }, options.timeoutMs);

  try {
    const response = await fetchWithTimeout(
      endpoint,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: callController.signal,
        body: JSON.stringify({
          model: options.model,
          prompt: options.prompt,
          format: "json",
          stream: useStream,
          options: {
            temperature: 0.2,
            num_ctx: 2048,
            num_predict: 400,
          },
        }),
      },
      options.timeoutMs
    );

    if (!response.ok) {
      return { reachable: false, rawText: "" };
    }

    if (!useStream) {
      const payload = (await response.json()) as { response?: unknown };
      return {
        reachable: true,
        rawText: typeof payload.response === "string" ? payload.response : "",
      };
    }

    if (!response.body) {
      return { reachable: false, rawText: "" };
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let accumulated = "";

    const abortReader = () => {
      void reader.cancel().catch(() => {});
    };
    callController.signal.addEventListener("abort", abortReader, { once: true });

    try {
      while (true) {
        if (callController.signal.aborted) break;
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const chunk = JSON.parse(trimmed) as { response?: unknown };
            if (
              typeof chunk.response === "string" &&
              chunk.response.length > 0
            ) {
              accumulated += chunk.response;
              options.onToken?.(chunk.response);
            }
          } catch {
            // Ignore malformed partial chunk lines
          }
        }
      }

      if (callController.signal.aborted) {
        if (timedOut) {
          return { reachable: false, rawText: "" };
        }
        throw new Error("Draft generation aborted.");
      }

      const tail = buffer.trim();
      if (tail) {
        try {
          const chunk = JSON.parse(tail) as { response?: unknown };
          if (typeof chunk.response === "string" && chunk.response.length > 0) {
            accumulated += chunk.response;
            options.onToken?.(chunk.response);
          }
        } catch {
          // Ignore trailing noise
        }
      }
    } finally {
      callController.signal.removeEventListener("abort", abortReader);
      reader.releaseLock();
    }

    return { reachable: true, rawText: accumulated };
  } finally {
    clearTimeout(fullCallTimer);
    if (options.signal) {
      options.signal.removeEventListener("abort", onExternalAbort);
    }
  }
}

export async function generateDraft(
  options: GenerateDraftOptions
): Promise<GenerateDraftResult> {
  const startMs = performance.now();
  const baseContext = buildEvidence(options.userId, options.founderId);
  const isFollowup = Boolean(options.followup);

  let originalSubject: string | undefined;
  let context: EvidenceBundle = baseContext;

  if (isFollowup) {
    const priorDraftRows = db
      .select({
        id: drafts.id,
        subject: drafts.subject,
        evidence: drafts.evidence,
      })
      .from(drafts)
      .where(
        and(
          eq(drafts.userId, options.userId),
          eq(drafts.founderId, options.founderId)
        )
      )
      .orderBy(desc(drafts.id))
      .all();

    const originalRow =
      priorDraftRows.find((row) => {
        const ev = row.evidence;
        return (
          typeof ev === "object" &&
          ev !== null &&
          !Array.isArray(ev) &&
          "version" in ev &&
          (ev as DraftStoredPayload).version === 2 &&
          !(ev as DraftStoredPayload).isFollowup
        );
      }) ?? priorDraftRows[0];

    if (originalRow) {
      originalSubject = originalRow.subject;
      const ev = originalRow.evidence;
      if (
        typeof ev === "object" &&
        ev !== null &&
        !Array.isArray(ev) &&
        "version" in ev &&
        (ev as DraftStoredPayload).version === 2
      ) {
        const stored = ev as DraftStoredPayload;
        context = restrictEvidenceBundle(baseContext, stored.evidenceUsed ?? []);
      }
    }
  }

  const cleanUserName =
    options.userName?.trim() || context.user.name.trim() || "Student";
  const allowedNames = buildAllowedNames(
    cleanUserName,
    context.founder.name,
    context.startup.name
  );

  const requestedMode: DraftRequestedMode = options.mode ?? "template";
  const ollamaUrl = options.ollamaUrl?.trim() || OLLAMA_URL;
  const model = options.model?.trim() || OLLAMA_MODEL;
  const timeoutMs = options.timeoutMs ?? OLLAMA_DRAFT_TIMEOUT_MS;

  let chosenDraft: StructuredDraft | null = null;
  let method: DraftGenerationMethod = "template";
  let fallbackReason: string | null = null;

  if (requestedMode === "ollama" && isLocalModelDisabled()) {
    method = "template";
    fallbackReason = "Local model is disabled; used template.";
  } else if (requestedMode === "ollama") {
    try {
      options.onStatus?.(
        isFollowup
          ? "Generating follow-up draft with local model..."
          : "Generating draft with local model..."
      );
      const prompt1 = buildDraftPrompt(
        context,
        options.tone,
        cleanUserName,
        undefined,
        { isFollowup, originalSubject }
      );
      const attempt1 = await callOllamaGenerate({
        ollamaUrl,
        model,
        prompt: prompt1,
        timeoutMs,
        signal: options.signal,
        onToken: options.onToken,
      });

      if (attempt1.reachable) {
        const parsed1 = parseModelDraftJson(attempt1.rawText);
        const check1 = parsed1
          ? checkDraft(parsed1, context.selectedItems, allowedNames, {
              founderName: context.founder.name,
              userName: cleanUserName,
              startupName: context.startup.name,
            })
          : null;

        if (parsed1 && check1 && check1.ok) {
          chosenDraft = parsed1;
          method = "ollama";
        } else {
          const correctionText = !parsed1
            ? "Output was not valid JSON matching {subject, sentences: [{text, kind, evidence_ids}]}."
            : check1!.flags
                .map(
                  (flag) =>
                    `- Sentence ${flag.sentence_index} [${flag.type}]: ${flag.detail}`
                )
                .join("\n");

          options.onStatus?.("Retrying model with claim-guard feedback...");
          const prompt2 = buildDraftPrompt(
            context,
            options.tone,
            cleanUserName,
            correctionText,
            { isFollowup, originalSubject }
          );
          const attempt2 = await callOllamaGenerate({
            ollamaUrl,
            model,
            prompt: prompt2,
            timeoutMs,
            signal: options.signal,
            onToken: options.onToken,
          });

          if (attempt2.reachable) {
            const parsed2 = parseModelDraftJson(attempt2.rawText);
            const check2 = parsed2
              ? checkDraft(parsed2, context.selectedItems, allowedNames, {
                  founderName: context.founder.name,
                  userName: cleanUserName,
                  startupName: context.startup.name,
                })
              : null;
            if (parsed2 && check2 && check2.ok) {
              chosenDraft = parsed2;
              method = "ollama";
            } else {
              method = "template (guard rejected model output)";
              fallbackReason = !parsed2
                ? "Model output was invalid JSON after retry."
                : `Guard rejected model output: ${check2!.flags
                    .slice(0, 2)
                    .map((f) => `${f.type} (${f.detail})`)
                    .join("; ")}`;
            }
          } else {
            method = "template";
            fallbackReason =
              "Local model timed out or stopped responding during retry; used template.";
          }
        }
      } else {
        method = "template";
        fallbackReason = `Local model (${model}) at ${ollamaUrl} was unreachable; used template.`;
      }
    } catch (error) {
      if (options.signal?.aborted) {
        throw error;
      }
      // Ollama unreachable, timed out, or failed -> deterministic template fallback
      method = "template";
      fallbackReason = `Local model (${model}) was unavailable or timed out; used template.`;
    }
  }

  if (!chosenDraft) {
    chosenDraft = isFollowup
      ? buildFollowupTemplateDraft(
          context,
          options.tone,
          cleanUserName,
          originalSubject
        )
      : buildTemplateDraft(context, options.tone, cleanUserName);
  }

  const finalCheck = checkDraft(chosenDraft, context.items, allowedNames, {
    founderName: context.founder.name,
    userName: cleanUserName,
    startupName: context.startup.name,
  });
  const body = formatDraftBody(chosenDraft.sentences);
  const durationMs = Math.round(performance.now() - startMs);

  const storedPayload: DraftStoredPayload = {
    version: 2,
    tone: options.tone,
    method,
    durationMs,
    noDirectOverlap: context.noDirectOverlap,
    sentences: chosenDraft.sentences,
    evidenceUsed: context.selectedItems,
    flags: finalCheck.flags,
    fallbackReason,
    isFollowup,
  };

  const inserted = db.transaction((tx) => {
    const savedDraft = tx
      .insert(drafts)
      .values({
        userId: context.user.id,
        founderId: context.founder.id,
        subject: chosenDraft.subject,
        body,
        evidence: storedPayload,
        status: "draft",
      })
      .returning({ id: drafts.id })
      .all()[0];

    if (!savedDraft) {
      throw new Error("Failed to save generated draft.");
    }

    const nowIso = new Date().toISOString();
    const existingNonDemo = tx
      .select({
        id: outreach.id,
        status: outreach.status,
      })
      .from(outreach)
      .where(
        and(
          eq(outreach.userId, context.user.id),
          eq(outreach.founderId, context.founder.id),
          eq(outreach.isDemo, false)
        )
      )
      .limit(1)
      .all()[0];

    const existingOutreach =
      existingNonDemo ??
      (isFollowup
        ? tx
            .select({
              id: outreach.id,
              status: outreach.status,
            })
            .from(outreach)
            .where(
              and(
                eq(outreach.userId, context.user.id),
                eq(outreach.founderId, context.founder.id)
              )
            )
            .orderBy(desc(outreach.id))
            .limit(1)
            .all()[0]
        : undefined);

    if (!existingOutreach) {
      tx.insert(outreach)
        .values({
          userId: context.user.id,
          founderId: context.founder.id,
          draftId: savedDraft.id,
          status: "drafted",
          isDemo: false,
          updatedAt: nowIso,
        })
        .run();
    } else {
      tx.update(outreach)
        .set({
          draftId: savedDraft.id,
          status:
            existingOutreach.status === "drafted"
              ? "drafted"
              : existingOutreach.status,
          updatedAt: nowIso,
        })
        .where(eq(outreach.id, existingOutreach.id))
        .run();
    }

    return savedDraft;
  });

  return {
    draftId: inserted.id,
    draft: chosenDraft,
    body,
    flags: finalCheck.flags,
    method,
    fallbackReason,
    evidence_used: context.selectedItems,
    all_evidence: context.items,
    allowedNames,
    durationMs,
    noDirectOverlap: context.noDirectOverlap,
    tone: options.tone,
    isFollowup,
  };
}
