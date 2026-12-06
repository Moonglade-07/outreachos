import { z } from "zod";

export const DRAFT_TONES = ["formal", "casual", "short"] as const;
export type DraftTone = (typeof DRAFT_TONES)[number];

export const DRAFT_SENTENCE_KINDS = ["claim", "neutral"] as const;
export type DraftSentenceKind = (typeof DRAFT_SENTENCE_KINDS)[number];

export interface EvidenceRef {
  id: string;
  side: "user" | "founder" | "startup";
  kind: string;
  text: string;
}

export interface DraftSentence {
  text: string;
  kind: DraftSentenceKind;
  evidence_ids: string[];
}

export interface StructuredDraft {
  subject: string;
  sentences: DraftSentence[];
}

export type ClaimFlagType =
  | "unknown evidence"
  | "unsupported number"
  | "unsupported entity"
  | "unsupported flattery"
  | "false relationship"
  | "claim attributed to wrong person"
  | "greeting does not address the founder";

export interface ClaimFlag {
  sentence_index: number;
  type: ClaimFlagType;
  detail: string;
}

export interface ClaimCheckResult {
  ok: boolean;
  flags: ClaimFlag[];
}

export type DraftGenerationMethod =
  | "ollama"
  | "template"
  | "template (guard rejected model output)";

export const draftToneSchema = z.enum(DRAFT_TONES);

export const draftSentenceSchema = z.object({
  text: z.string().trim().min(1).max(600),
  kind: z.enum(DRAFT_SENTENCE_KINDS),
  evidence_ids: z.array(z.string().trim().min(1)).default([]),
});

export const structuredDraftSchema = z.object({
  subject: z.string().trim().min(1).max(200),
  sentences: z.array(draftSentenceSchema).min(1).max(16),
});

/**
 * Formats structured sentences into clean readable email paragraphs while
 * keeping sentence boundaries deterministic for free-text re-checking.
 */
export function formatDraftBody(sentences: DraftSentence[]): string {
  const cleaned = sentences
    .map((sentence) => ({
      ...sentence,
      text: sentence.text.trim(),
    }))
    .filter((sentence) => sentence.text.length > 0);

  if (cleaned.length === 0) return "";
  if (cleaned.length === 1) return cleaned[0].text;

  const paragraphs: string[] = [];
  let claimBuffer: string[] = [];

  const flushClaims = () => {
    if (claimBuffer.length > 0) {
      paragraphs.push(claimBuffer.join(" "));
      claimBuffer = [];
    }
  };

  for (let i = 0; i < cleaned.length; i++) {
    const sentence = cleaned[i];
    const isGreeting =
      i === 0 &&
      sentence.kind === "neutral" &&
      /^(?:hi|hello|hey|dear)\b/i.test(sentence.text);

    if (isGreeting) {
      flushClaims();
      paragraphs.push(sentence.text);
      continue;
    }

    if (sentence.kind === "claim") {
      claimBuffer.push(sentence.text);
      continue;
    }

    // Remaining neutral sentences (ask, thanks, sign-off) sit on their own paragraphs
    flushClaims();
    paragraphs.push(sentence.text);
  }

  flushClaims();
  return paragraphs.join("\n\n");
}
