import { eq } from "drizzle-orm";
import { db } from "../db/index.ts";
import { founderEmbeddings } from "../db/schema.ts";
import { getSimilarityMode } from "./config.ts";
import type { MatchInputFact } from "./match.ts";

export const EMBEDDING_MODEL = "Xenova/all-MiniLM-L6-v2";

export interface SimilarityFounderEntry {
  founderId: number;
  bio: string | null;
  skills: string[];
  interests: string[];
  whyGood: string | null;
}

export interface SimilarityResult {
  mode: "semantic" | "lexical";
  scores: Map<number, number>;
}

export interface SimilarityOptions {
  forceLexical?: boolean;
  skipCache?: boolean;
}

const LEXICAL_STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "been",
  "both",
  "built",
  "by",
  "for",
  "from",
  "has",
  "have",
  "in",
  "into",
  "is",
  "it",
  "its",
  "of",
  "on",
  "or",
  "that",
  "the",
  "their",
  "this",
  "to",
  "used",
  "using",
  "was",
  "were",
  "with",
]);

type FeatureExtractor = (
  text: string,
  options: { pooling: "mean"; normalize: boolean }
) => Promise<{ data: ArrayLike<number> }>;

let cachedExtractorPromise: Promise<FeatureExtractor | null> | null = null;

function collapse(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function buildUserFactsText(facts: MatchInputFact[]): string {
  return facts
    .filter((fact) => fact.type !== "coursework")
    .map((fact) => collapse(fact.value))
    .filter(Boolean)
    .join(", ");
}

export function buildFounderProfileText(entry: SimilarityFounderEntry): string {
  const parts: string[] = [];
  if (entry.bio) parts.push(entry.bio);
  if (entry.skills.length > 0) parts.push(entry.skills.join(", "));
  if (entry.interests.length > 0) parts.push(entry.interests.join(", "));
  if (entry.whyGood) parts.push(entry.whyGood);
  return collapse(parts.join(" | "));
}

function tokenizeForLexical(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9+#. ]+/g, " ")
    .split(/\s+/)
    .map((token) => token.replace(/^\.+|\.+$/g, "").trim())
    .filter((token) => token.length >= 2 && !LEXICAL_STOPWORDS.has(token));
  return new Set(tokens);
}

export function lexicalJaccardSimilarity(textA: string, textB: string): number {
  const setA = tokenizeForLexical(textA);
  const setB = tokenizeForLexical(textB);
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  setA.forEach((token) => {
    if (setB.has(token)) {
      intersection++;
    }
  });

  const union = setA.size + setB.size - intersection;
  if (union <= 0) return 0;
  return Math.max(0, Math.min(1, intersection / union));
}

export function cosineSimilarity(vecA: number[], vecB: number[]): number {
  if (vecA.length === 0 || vecA.length !== vecB.length) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    const a = vecA[i];
    const b = vecB[i];
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }

  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom <= 0) return 0;
  return Math.max(0, Math.min(1, dot / denom));
}

async function getEmbeddingExtractor(): Promise<FeatureExtractor | null> {
  if (!cachedExtractorPromise) {
    cachedExtractorPromise = (async () => {
      try {
        const transformersPkg = "@huggingface/transformers";
        const transformers = (await import(
          /* webpackIgnore: true */ transformersPkg
        )) as {
          pipeline?: (
            task: string,
            model: string,
            opts: Record<string, unknown>
          ) => Promise<FeatureExtractor>;
        };
        if (typeof transformers.pipeline !== "function") {
          return null;
        }
        const pipeFn = transformers.pipeline;

        try {
          return await pipeFn("feature-extraction", EMBEDDING_MODEL, {
            dtype: "q8",
            local_files_only: true,
          });
        } catch {
          return await pipeFn("feature-extraction", EMBEDDING_MODEL, {
            dtype: "q8",
          });
        }
      } catch {
        return null;
      }
    })();
  }

  return cachedExtractorPromise;
}

async function embedText(
  extractor: FeatureExtractor,
  text: string
): Promise<number[]> {
  const output = await extractor(text, { pooling: "mean", normalize: true });
  return Array.from(output.data, (value) => Number(value.toFixed(6)));
}

function computeLexicalScores(
  userText: string,
  entries: SimilarityFounderEntry[]
): SimilarityResult {
  const scores = new Map<number, number>();
  for (const entry of entries) {
    const founderText = buildFounderProfileText(entry);
    scores.set(
      entry.founderId,
      lexicalJaccardSimilarity(userText, founderText)
    );
  }
  return { mode: "lexical", scores };
}

export async function computeFounderSimilarities(
  userFacts: MatchInputFact[],
  entries: SimilarityFounderEntry[],
  options: SimilarityOptions = {}
): Promise<SimilarityResult> {
  const userText = buildUserFactsText(userFacts);
  const forceLexical =
    Boolean(options.forceLexical) || getSimilarityMode() === "lexical";
  if (!userText || entries.length === 0 || forceLexical) {
    return computeLexicalScores(userText, entries);
  }

  try {
    const extractor = await getEmbeddingExtractor();
    if (!extractor) {
      return computeLexicalScores(userText, entries);
    }

    const userVector = await embedText(extractor, userText);
    const cachedRows = options.skipCache
      ? []
      : db
          .select({
            founderId: founderEmbeddings.founderId,
            vector: founderEmbeddings.vector,
          })
          .from(founderEmbeddings)
          .where(eq(founderEmbeddings.model, EMBEDDING_MODEL))
          .all();

    const vectorByFounder = new Map<number, number[]>();
    for (const row of cachedRows) {
      if (Array.isArray(row.vector) && row.vector.length > 0) {
        vectorByFounder.set(row.founderId, row.vector);
      }
    }

    const newlyComputed: Array<{ founderId: number; vector: number[] }> = [];
    for (const entry of entries) {
      if (vectorByFounder.has(entry.founderId)) continue;
      const profileText = buildFounderProfileText(entry);
      if (!profileText) {
        vectorByFounder.set(entry.founderId, []);
        continue;
      }
      const vec = await embedText(extractor, profileText);
      vectorByFounder.set(entry.founderId, vec);
      newlyComputed.push({ founderId: entry.founderId, vector: vec });
    }

    if (!options.skipCache && newlyComputed.length > 0) {
      const nowIso = new Date().toISOString();
      db.transaction((tx) => {
        for (const item of newlyComputed) {
          tx.insert(founderEmbeddings)
            .values({
              founderId: item.founderId,
              vector: item.vector,
              model: EMBEDDING_MODEL,
              createdAt: nowIso,
            })
            .onConflictDoUpdate({
              target: founderEmbeddings.founderId,
              set: {
                vector: item.vector,
                model: EMBEDDING_MODEL,
                createdAt: nowIso,
              },
            })
            .run();
        }
      });
    }

    const scores = new Map<number, number>();
    for (const entry of entries) {
      const founderVector = vectorByFounder.get(entry.founderId) ?? [];
      scores.set(entry.founderId, cosineSimilarity(userVector, founderVector));
    }

    return { mode: "semantic", scores };
  } catch {
    return computeLexicalScores(userText, entries);
  }
}
