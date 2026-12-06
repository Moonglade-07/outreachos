import { db } from "../db/index.ts";
import { drafts, type DraftStoredPayload } from "../db/schema.ts";
import { checkDraft } from "./claim-guard.ts";
import { OLLAMA_MODEL, OLLAMA_URL } from "./config.ts";
import {
  formatDraftBody,
  structuredDraftSchema,
  type ClaimFlag,
  type DraftGenerationMethod,
  type DraftSentence,
  type DraftTone,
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
}

export async function isLocalModelAvailable(
  ollamaUrl: string = OLLAMA_URL
): Promise<boolean> {
  if (
    process.env.DISABLE_LOCAL_MODEL?.trim().toLowerCase() === "true" ||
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

function formatUserSharedPhrase(item: EvidenceItem, tone: DraftTone): string {
  const text = item.text.trim();
  switch (item.kind) {
    case "education":
      return tone === "formal"
        ? `currently studying at ${text}`
        : `studying at ${text}`;
    case "company":
      return `worked at ${text}`;
    case "skill":
      return `experience with ${text}`;
    case "interest":
      return tone === "short" ? `explore ${text}` : `been exploring ${text}`;
    case "project":
      return `built ${text}`;
    default:
      return `experience in ${text}`;
  }
}

function buildUserSharedSentences(
  pairs: SharedEvidencePair[],
  tone: DraftTone
): DraftSentence[] {
  const uniqueUserItems = Array.from(
    new Map(pairs.map((p) => [p.userItem.id, p.userItem])).values()
  );
  if (uniqueUserItems.length === 0) return [];

  if (tone === "short") {
    const lead = uniqueUserItems[0];
    const rest = uniqueUserItems.slice(1, 2);
    if (rest.length === 0) {
      return [
        {
          text:
            lead.kind === "company" || lead.kind === "project"
              ? `I ${formatUserSharedPhrase(lead, tone)}.`
              : lead.kind === "education"
                ? `I am ${formatUserSharedPhrase(lead, tone)}.`
                : lead.kind === "interest"
                  ? `I ${formatUserSharedPhrase(lead, tone)}.`
                  : `I have ${formatUserSharedPhrase(lead, tone)}.`,
          kind: "claim",
          evidence_ids: [lead.id],
        },
      ];
    }

    const first = lead;
    const second = rest[0];
    if (first.kind === "education" && second.kind === "skill") {
      return [
        {
          text: `I am studying at ${first.text.trim()} and work with ${second.text.trim()}.`,
          kind: "claim",
          evidence_ids: [first.id, second.id],
        },
      ];
    }
    if (first.kind === "company" && second.kind === "interest") {
      return [
        {
          text: `I worked at ${first.text.trim()} and have been exploring ${second.text.trim()}.`,
          kind: "claim",
          evidence_ids: [first.id, second.id],
        },
      ];
    }
  }

  const sentences: DraftSentence[] = [];
  const bgItem = uniqueUserItems.find(
    (item) => item.kind === "education" || item.kind === "company"
  );
  const focusItems = uniqueUserItems.filter((item) => item.id !== bgItem?.id);

  if (bgItem) {
    sentences.push({
      text:
        bgItem.kind === "education"
          ? `I am ${formatUserSharedPhrase(bgItem, tone)}.`
          : `I ${formatUserSharedPhrase(bgItem, tone)}.`,
      kind: "claim",
      evidence_ids: [bgItem.id],
    });
  }

  if (focusItems.length === 1) {
    const item = focusItems[0];
    sentences.push({
      text:
        item.kind === "interest"
          ? `I have been exploring ${item.text.trim()}.`
          : item.kind === "project"
            ? `I built ${item.text.trim()}.`
            : `I have experience with ${item.text.trim()}.`,
      kind: "claim",
      evidence_ids: [item.id],
    });
  } else if (focusItems.length >= 2) {
    const picked = focusItems.slice(0, 2);
    const clauses = picked.map((item) => {
      if (item.kind === "interest") return `been exploring ${item.text.trim()}`;
      if (item.kind === "project") return `built ${item.text.trim()}`;
      return `worked with ${item.text.trim()}`;
    });
    sentences.push({
      text: `I have ${clauses[0]} and ${clauses[1]}.`,
      kind: "claim",
      evidence_ids: picked.map((item) => item.id),
    });
  }

  return sentences;
}

function buildTargetSharedSentences(
  pairs: SharedEvidencePair[],
  startupName: string,
  tone: DraftTone
): DraftSentence[] {
  const uniqueTargetItems = Array.from(
    new Map(pairs.map((p) => [p.founderItem.id, p.founderItem])).values()
  );
  if (uniqueTargetItems.length === 0) return [];

  const founderEdu = uniqueTargetItems.find(
    (item) => item.side === "founder" && item.kind === "education"
  );
  const founderCompany = uniqueTargetItems.find(
    (item) => item.side === "founder" && item.kind === "past_company"
  );
  const founderFocus = uniqueTargetItems.filter(
    (item) =>
      item.side === "founder" &&
      (item.kind === "skill" || item.kind === "interest")
  );
  const startupItems = uniqueTargetItems.filter(
    (item) => item.side === "startup"
  );

  const sentences: DraftSentence[] = [];
  const primaryFounder = founderEdu ?? founderCompany;
  if (primaryFounder) {
    sentences.push({
      text:
        primaryFounder.kind === "education"
          ? `Your background at ${startupName} also includes ${primaryFounder.text.trim()}.`
          : `You previously worked at ${primaryFounder.text.trim()} before ${startupName}.`,
      kind: "claim",
      evidence_ids: [primaryFounder.id],
    });
  }

  const sectorItem = startupItems.find((item) => item.kind === "sector");
  const cityItem = startupItems.find((item) => item.kind === "city");
  const topSkillOrInterest = founderFocus[0];

  if (tone === "short") {
    if (sectorItem) {
      sentences.push({
        text: `${startupName} focuses on ${sectorItem.text.trim()}.`,
        kind: "claim",
        evidence_ids: [sectorItem.id],
      });
    } else if (topSkillOrInterest && sentences.length === 0) {
      sentences.push({
        text: `Your work at ${startupName} highlights ${topSkillOrInterest.text.trim()}.`,
        kind: "claim",
        evidence_ids: [topSkillOrInterest.id],
      });
    }
    return sentences;
  }

  if (sectorItem && topSkillOrInterest) {
    sentences.push({
      text: `${startupName} builds in ${sectorItem.text.trim()}, and your profile highlights ${topSkillOrInterest.text.trim()}.`,
      kind: "claim",
      evidence_ids: [sectorItem.id, topSkillOrInterest.id],
    });
  } else if (sectorItem) {
    sentences.push({
      text: `${startupName} focuses on ${sectorItem.text.trim()}.`,
      kind: "claim",
      evidence_ids: [sectorItem.id],
    });
  } else if (topSkillOrInterest) {
    sentences.push({
      text: `Your work at ${startupName} focuses on ${topSkillOrInterest.text.trim()}.`,
      kind: "claim",
      evidence_ids: [topSkillOrInterest.id],
    });
  } else if (cityItem && sentences.length < 2) {
    sentences.push({
      text: `${startupName} operates in ${cityItem.text.trim()}.`,
      kind: "claim",
      evidence_ids: [cityItem.id],
    });
  }

  return sentences;
}

function pickConcreteWhyGoodClause(rawWhyGood: string): string {
  const parts = rawWhyGood
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  const usable = parts.filter(
    (part) =>
      !/headcount|sources conflict|team size sources/i.test(part)
  );
  const candidates = usable.length > 0 ? usable : parts;

  const productClause = candidates.find(
    (part) =>
      !/^(?:YC\s|Series\s|\$[\d.]+[MB]|founded\s+\d{4}|founders\s)/i.test(part) &&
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
      text: `I ${clauses.join(" and ")}, and I am looking for an internship.`,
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
    const pairLimit = tone === "short" ? 2 : 3;
    const selectedPairs = context.shared.slice(0, pairLimit);

    sentences.push(...buildUserSharedSentences(selectedPairs, tone));
    sentences.push(
      ...buildTargetSharedSentences(selectedPairs, startupName, tone)
    );

    if (tone === "formal") {
      sentences.push({
        text: `Would appreciate learning how early engineering teams at ${startupName} approach internship work.`,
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
        : `Could we do a 15-minute chat soon?`;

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
  corrections?: string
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
    correctionSection,
  ]
    .filter((line) => line !== undefined)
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
  const context = buildEvidence(options.userId, options.founderId);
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

  if (requestedMode === "ollama") {
    try {
      options.onStatus?.("Generating draft with local model...");
      const prompt1 = buildDraftPrompt(context, options.tone, cleanUserName);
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
            correctionText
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
    chosenDraft = buildTemplateDraft(context, options.tone, cleanUserName);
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
  };

  const inserted = db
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

  if (!inserted) {
    throw new Error("Failed to save generated draft.");
  }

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
  };
}
