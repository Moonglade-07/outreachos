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

export interface GenerateDraftOptions {
  userId: number;
  founderId: number;
  tone: DraftTone;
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
  evidence_used: EvidenceItem[];
  all_evidence: EvidenceItem[];
  allowedNames: string[];
  durationMs: number;
  noDirectOverlap: boolean;
  tone: DraftTone;
}

function buildSharedSentence(
  pair: SharedEvidencePair,
  startupName: string,
  tone: DraftTone
): DraftSentence {
  const userText = pair.userItem.text.trim();
  const targetText = pair.founderItem.text.trim();
  const sameText = userText.toLowerCase() === targetText.toLowerCase();
  const evidenceIds = [pair.userItem.id, pair.founderItem.id];

  switch (pair.kind) {
    case "college": {
      if (tone === "short") {
        return {
          text: sameText
            ? `I study at ${userText} and noticed you also studied there.`
            : `I study at ${userText} and saw your background includes ${targetText}.`,
          kind: "claim",
          evidence_ids: evidenceIds,
        };
      }
      return {
        text: sameText
          ? `I am currently studying at ${userText} and noticed we share that college connection.`
          : `I am studying at ${userText} and noticed from your profile (${targetText}) that we share that college connection.`,
        kind: "claim",
        evidence_ids: evidenceIds,
      };
    }

    case "company": {
      if (tone === "short") {
        return {
          text: sameText
            ? `I noticed we both spent time at ${targetText}.`
            : `I noticed we both spent time at ${targetText} (${userText}).`,
          kind: "claim",
          evidence_ids: evidenceIds,
        };
      }
      return {
        text: sameText
          ? `I saw we both worked at ${targetText}, which stood out while researching ${startupName}.`
          : `I saw we both worked at ${targetText} (listed as ${userText} on my profile) while learning about ${startupName}.`,
        kind: "claim",
        evidence_ids: evidenceIds,
      };
    }

    case "skill": {
      if (tone === "short") {
        return {
          text: sameText
            ? `My experience with ${userText} aligns directly with your work at ${startupName}.`
            : `My experience with ${userText} aligns with ${targetText} at ${startupName}.`,
          kind: "claim",
          evidence_ids: evidenceIds,
        };
      }
      return {
        text: sameText
          ? `I work with ${userText}, which aligns closely with your focus on ${targetText} at ${startupName}.`
          : `My background includes ${userText}, which connects closely to your work on ${targetText} at ${startupName}.`,
        kind: "claim",
        evidence_ids: evidenceIds,
      };
    }

    case "interest": {
      if (tone === "short") {
        return {
          text: `I explore ${userText} and noticed your focus on ${targetText}.`,
          kind: "claim",
          evidence_ids: evidenceIds,
        };
      }
      return {
        text: sameText
          ? `I follow ${userText} closely and saw you focus on ${targetText} at ${startupName}.`
          : `I spend time exploring ${userText} and noticed your interest in ${targetText} at ${startupName}.`,
        kind: "claim",
        evidence_ids: evidenceIds,
      };
    }

    case "sector": {
      if (tone === "short") {
        return {
          text: `My interest in ${userText} aligns with ${startupName} in ${targetText}.`,
          kind: "claim",
          evidence_ids: evidenceIds,
        };
      }
      return {
        text: `I have been exploring ${userText} and saw that ${startupName} focuses on ${targetText}.`,
        kind: "claim",
        evidence_ids: evidenceIds,
      };
    }

    case "city": {
      return {
        text: `With ties to ${userText}, I noted that ${startupName} is based in ${targetText}.`,
        kind: "claim",
        evidence_ids: evidenceIds,
      };
    }
  }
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
      ? `Dear ${founderFirstName},`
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

    for (const pair of selectedPairs) {
      sentences.push(buildSharedSentence(pair, startupName, tone));
    }

    if (tone === "formal") {
      sentences.push({
        text: `I am looking to learn how early engineering teams at ${startupName} approach internship work.`,
        kind: "neutral",
        evidence_ids: [],
      });
    }
  } else if (context.topicFacts.length > 0) {
    const firstTopic = context.topicFacts[0];
    const firstIds = firstTopic.userItem
      ? [firstTopic.targetItem.id, firstTopic.userItem.id]
      : [firstTopic.targetItem.id];

    sentences.push({
      text: firstTopic.userItem
        ? `Although we do not share direct company or college overlap, my work with ${firstTopic.userItem.text} made me keen to understand ${firstTopic.targetItem.text} at ${startupName}.`
        : `Although we do not share direct background overlap, I am interested in learning about ${firstTopic.targetItem.text} at ${startupName}.`,
      kind: "claim",
      evidence_ids: firstIds,
    });

    if (tone !== "short" && context.topicFacts.length > 1) {
      const secondTopic = context.topicFacts[1];
      const secondIds = secondTopic.userItem
        ? [secondTopic.targetItem.id, secondTopic.userItem.id]
        : [secondTopic.targetItem.id];

      sentences.push({
        text: secondTopic.userItem
          ? `My focus on ${secondTopic.userItem.text} also aligns with learning how ${startupName} operates within ${secondTopic.targetItem.text}.`
          : `I would especially appreciate hearing your perspective on building in ${secondTopic.targetItem.text} at ${startupName}.`,
        kind: "claim",
        evidence_ids: secondIds,
      });
    }
  } else {
    sentences.push({
      text: `Although we have no direct background overlap, I would appreciate learning about the team at ${startupName}.`,
      kind: "neutral",
      evidence_ids: [],
    });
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
  const senderFacts = context.selectedItems.filter((i) => i.side === "user");
  const targetFacts = context.selectedItems.filter((i) => i.side !== "user");

  const senderLines = senderFacts
    .map((item) => `- [${item.id}] (${item.kind}): ${item.text}`)
    .join("\n");
  const targetLines = targetFacts
    .map((item) => `- [${item.id}] (${item.side} ${item.kind}): ${item.text}`)
    .join("\n");

  const overlapNote = context.noDirectOverlap
    ? "No direct college/company/skill overlap exists; frame the note honestly around the given topic facts without pretending shared history."
    : "Highlight the strongest shared background facts first.";

  const correctionSection = corrections
    ? `\nCORRECTIONS REQUIRED FROM CLAIM GUARD (fix every issue below):\n${corrections}\n`
    : "";

  return [
    "Write a cold internship outreach email as ONE valid JSON object matching this exact schema (output ONLY raw JSON, no duplicate keys):",
    `{"subject":"Quick note about Startup","sentences":[{"text":"Hi Name,","kind":"neutral","evidence_ids":[]},{"text":"One factual claim sentence referencing exact facts.","kind":"claim","evidence_ids":["u:...","f:..."]},{"text":"Would you be open to a 15-minute chat for advice on internships?","kind":"neutral","evidence_ids":[]},{"text":"Thanks,\\nSender","kind":"neutral","evidence_ids":[]}]}`,
    "",
    "Participants (the ONLY proper names allowed in neutral sentences):",
    `- Founder: ${context.founder.name}`,
    `- Startup: ${context.startup.name}`,
    `- Sender: ${userName}`,
    "",
    "Sender facts (ONLY claim these about Sender):",
    senderLines || "- (none)",
    "",
    "Founder / Startup facts (ONLY claim these about Founder or Startup):",
    targetLines || "- (none)",
    "",
    "Rules:",
    `1. Tone: ${tone}. Target body length: ${wordTarget}. Write subjects in sentence case (e.g. "Quick note about ${context.startup.name}").`,
    `2. ${overlapNote}`,
    "3. Put ONLY ONE short sentence per element inside sentences[] (4 to 6 elements total: greeting, 1-3 claim sentences, 15-minute chat ask, sign-off).",
    '4. Every sentence stating a fact MUST have "kind": "claim" and copy exact full IDs from above into "evidence_ids" (e.g. "s:32:sector", "u:260", "f:2:education:0").',
    `5. "neutral" sentences ("evidence_ids": []) are strictly for greeting, one clear ask (a 15-minute chat or advice), thanks, or sign-off, and must contain NO facts, numbers (except "15-minute chat"), or proper nouns besides Founder, Startup, and Sender.`,
    "6. Use ONLY entities and numbers verbatim from the cited evidence items. Invent nothing.",
    '7. NO flattery or superlatives (never use "amazing", "leading", "world-class", "revolutionary", "incredible", "love what you do").',
    "8. NO claim that Sender knows Founder, has met them, or shares mutual connections.",
    `9. End with a sign-off containing "${userName}".`,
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

  const ollamaUrl = options.ollamaUrl?.trim() || OLLAMA_URL;
  const model = options.model?.trim() || OLLAMA_MODEL;
  const timeoutMs = options.timeoutMs ?? OLLAMA_DRAFT_TIMEOUT_MS;

  let chosenDraft: StructuredDraft | null = null;
  let method: DraftGenerationMethod = "template";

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
        ? checkDraft(parsed1, context.selectedItems, allowedNames)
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
            ? checkDraft(parsed2, context.selectedItems, allowedNames)
            : null;
          if (parsed2 && check2 && check2.ok) {
            chosenDraft = parsed2;
            method = "ollama";
          } else {
            method = "template (guard rejected model output)";
          }
        } else {
          method = "template";
        }
      }
    }
  } catch (error) {
    if (options.signal?.aborted) {
      throw error;
    }
    // Ollama unreachable, timed out, or failed -> deterministic template fallback
    method = "template";
  }

  if (!chosenDraft) {
    chosenDraft = buildTemplateDraft(context, options.tone, cleanUserName);
  }

  const finalCheck = checkDraft(chosenDraft, context.items, allowedNames);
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
    evidence_used: context.selectedItems,
    all_evidence: context.items,
    allowedNames,
    durationMs,
    noDirectOverlap: context.noDirectOverlap,
    tone: options.tone,
  };
}
