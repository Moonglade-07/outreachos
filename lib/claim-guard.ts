import type {
  ClaimCheckResult,
  ClaimFlag,
  DraftSentence,
  EvidenceRef,
  StructuredDraft,
} from "./draft-types.ts";

const COMMON_CAPITALIZED_WORDS = new Set([
  // Pronouns & contractions (base word after apostrophe stripping)
  "i",
  "we",
  "you",
  "they",
  "he",
  "she",
  "it",
  "our",
  "your",
  "their",
  "my",
  "its",
  // Greetings, closings & polite conventions
  "hi",
  "hello",
  "hey",
  "dear",
  "best",
  "warm",
  "kind",
  "regards",
  "sincerely",
  "cheers",
  "thanks",
  "thank",
  "please",
  "sorry",
  "welcome",
  // Calendar
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
  "summer",
  "winter",
  "spring",
  "fall",
  "autumn",
  // Common sentence starters & determiners/connectors
  "the",
  "a",
  "an",
  "this",
  "that",
  "these",
  "those",
  "as",
  "at",
  "by",
  "for",
  "from",
  "in",
  "into",
  "of",
  "on",
  "over",
  "to",
  "with",
  "without",
  "about",
  "after",
  "before",
  "between",
  "during",
  "since",
  "through",
  "under",
  "when",
  "while",
  "where",
  "who",
  "whom",
  "whose",
  "why",
  "how",
  "what",
  "which",
  "does",
  "do",
  "did",
  "are",
  "is",
  "was",
  "were",
  "have",
  "has",
  "had",
  "would",
  "could",
  "should",
  "if",
  "because",
  "although",
  "though",
  "however",
  "additionally",
  "moreover",
  "meanwhile",
  "here",
  "there",
  "more",
  "less",
  "all",
  "any",
  "each",
  "both",
  "every",
  "some",
  "many",
  "several",
  "few",
  "most",
  "also",
  "given",
  "beyond",
  "currently",
  "recently",
  "lately",
  "recently",
  "would",
  "could",
  "should",
  "can",
  "will",
  "hope",
  "hoping",
  "happy",
  "glad",
  "quick",
  "brief",
  "short",
  // Generic roles/email words that are not proper entities on their own
  "re",
  "fwd",
  "intern",
  "internship",
  "internships",
  "student",
  "students",
  "founder",
  "founders",
  "co-founder",
  "cofounder",
  "startup",
  "startups",
  "company",
  "companies",
  "team",
  "role",
  "roles",
  "advice",
  "chat",
  "call",
  "note",
  "question",
  "questions",
  "inquiry",
  "background",
  "experience",
  "project",
  "projects",
  "skill",
  "skills",
  "interest",
  "interests",
  "education",
  "work",
  "engineering",
  "software",
  "developer",
  "developers",
  "product",
  "computer",
  "science",
  "technology",
  "tech",
  "sector",
  "stage",
  "fellow",
  "seeing",
  "following",
  "exploring",
  "studying",
  "building",
  "reaching",
  "noticing",
  "connecting",
  "learning",
  "looking",
  "working",
  "trying",
  "interested",
  "open",
  "no",
  "yes",
  "not",
  "one",
  "two",
]);

const SUBJECT_TITLECASE_STOPWORDS = new Set([
  "learning",
  "more",
  "about",
  "regarding",
  "solutions",
  "solution",
  "opportunities",
  "opportunity",
  "discuss",
  "discussing",
  "exploring",
  "interest",
  "interested",
  "looking",
  "quick",
  "brief",
  "chat",
  "question",
  "note",
  "connecting",
  "internship",
  "internships",
  "advice",
  "inquiry",
  "collaborating",
  "application",
]);

const ENTITY_ALIAS_GROUPS: string[][] = [
  ["iit bombay", "iitb", "indian institute of technology bombay"],
  ["iit delhi", "iitd", "indian institute of technology delhi"],
  ["iit madras", "iitm", "indian institute of technology madras"],
  ["iit kanpur", "iitk", "indian institute of technology kanpur"],
  ["iit kharagpur", "iitkgp", "indian institute of technology kharagpur"],
  ["iit roorkee", "iitr", "indian institute of technology roorkee"],
  ["iit guwahati", "iitg", "indian institute of technology guwahati"],
  ["iit hyderabad", "iith", "indian institute of technology hyderabad"],
  ["iit bhu", "iit (bhu) varanasi", "iit varanasi"],
  ["bits pilani", "bits, pilani", "birla institute of technology and science pilani"],
  ["react", "react.js", "reactjs"],
  ["node", "node.js", "nodejs"],
  ["next", "next.js", "nextjs"],
  ["express", "express.js", "expressjs"],
  ["postgresql", "postgres"],
  ["ai agent", "ai agents"],
];

const FLATTERY_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "amazing", regex: /\bamazing\b/i },
  { label: "incredible", regex: /\bincredible\b/i },
  { label: "extraordinary", regex: /\bextraordinary\b/i },
  { label: "phenomenal", regex: /\bphenomenal\b/i },
  { label: "revolutionary", regex: /\brevolutionary\b/i },
  { label: "groundbreaking", regex: /\bgroundbreaking\b/i },
  { label: "game-changing", regex: /\bgame[-\s]changing\b/i },
  { label: "world-class", regex: /\bworld[-\s]class\b/i },
  { label: "best-in-class", regex: /\bbest[-\s]in[-\s]class\b/i },
  { label: "the best", regex: /\bthe\s+best\b/i },
  {
    label: "leading",
    regex: /\b(?:industry[-\s]leading|market[-\s]leading|category[-\s]leading|leading(?!\s+to\b))\b/i,
  },
  { label: "top-notch", regex: /\btop[-\s]notch\b/i },
  { label: "unmatched", regex: /\bunmatched\b/i },
  { label: "unparalleled", regex: /\bunparalleled\b/i },
  { label: "visionary", regex: /\bvisionary\b/i },
  { label: "genius", regex: /\bgenius\b/i },
  { label: "trailblazing", regex: /\btrailblaz(?:ing|er)\b/i },
  { label: "stellar", regex: /\bstellar\b/i },
  { label: "superstar / rockstar", regex: /\b(?:superstar|rockstar)\b/i },
  { label: "cutting-edge", regex: /\bcutting[-\s]edge\b/i },
  { label: "state-of-the-art", regex: /\bstate[-\s]of[-\s]the[-\s]art\b/i },
  { label: "category-defining", regex: /\bcategory[-\s]defining\b/i },
  { label: "fastest-growing", regex: /\bfastest[-\s]growing\b/i },
  { label: "number one / #1", regex: /(?:#1\b|\bnumber\s+one\b)/i },
  {
    label: "flattery praise phrase",
    regex:
      /\b(?:huge\s+(?:fan|admirer)|big\s+fan|love\s+what\s+you(?:'re|\s+are)?\s+(?:do|doing|building)|love\s+your\s+work|blown\s+away|deeply\s+admire|truly\s+inspiring)\b/i,
  },
];

const RELATIONSHIP_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  {
    label: "mutual connection claim",
    regex:
      /\b(?:mutual\s+(?:friend|connection|acquaintance|colleague|contact)s?|shared\s+connection|we\s+share\s+a\s+mutual)\b/i,
  },
  {
    label: "referral claim",
    regex:
      /\b(?:referred\s+(?:me|us)\s+to\s+you|put\s+us\s+in\s+touch|told\s+me\s+to\s+(?:reach\s+out|email|contact|message)|(?:suggested|asked|recommended)\s+(?:that\s+)?I\s+reach\s+out|friend\s+of\s+mine|colleague\s+of\s+yours)\b/i,
  },
  {
    label: "prior meeting claim",
    regex:
      /\b(?:(?:we|I)\s+met\s+(?:you\s+)?(?:at|in|during|last|recently|earlier|before)|when\s+we\s+met|since\s+we\s+met|after\s+we\s+met|(?:great|nice|good)\s+(?:seeing\s+you\s+again|catching\s+up|to\s+reconnect)|following\s+up\s+on\s+our\s+(?:call|chat|meeting|conversation)|(?:we|I)\s+(?:spoke|talked)\s+(?:recently|earlier|at|about)|as\s+discussed)\b/i,
  },
  {
    label: "existing acquaintance claim",
    regex:
      /\b(?:(?:we|I)\s+(?:already\s+)?know\s+each\s+other|I(?:'ve|\s+have)\s+known\s+you(?:\s+for|\s+since)?)\b/i,
  },
];

const SCHEDULING_ASK_EXEMPTION =
  /\b(?:(?:10|15|20)[-\s](?:minute|min)s?(?:\s+(?:chat|call|conversation|intro|coffee))?|for\s+(?:10|15|20)\s+(?:minute|min)s?)\b/gi;

const WORD_COUNT_PATTERN =
  /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(years?|yrs?|months?|weeks?|internships?|companies|startups|projects|users|customers|engineers|teammates|people)\b/gi;

const WRITTEN_NUMBER_VALUE: Record<string, string> = {
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
  ten: "10",
  eleven: "11",
  twelve: "12",
};

const CAPITALIZED_WORD_RE = /^[A-Z][a-zA-Z0-9.+/-]*$/;
const ALL_CAPS_RE = /^[A-Z][A-Z0-9]{1,}$/;
const MULTI_CAPS_RE = /[a-z][A-Z]|[A-Z][a-z]+[A-Z]/;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizePhrase(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s*\/\s*/g, "/")
    .replace(/\s+/g, " ")
    .trim();
}

function phraseInTexts(needle: string, allowedTexts: string[]): boolean {
  const cleanNeedle = normalizePhrase(needle);
  if (!cleanNeedle) return true;

  const variants = new Set<string>([cleanNeedle]);
  for (const group of ENTITY_ALIAS_GROUPS) {
    if (group.some((alias) => alias === cleanNeedle)) {
      for (const alias of group) variants.add(alias);
    }
  }

  for (const rawHay of allowedTexts) {
    const lowerHay = rawHay.toLowerCase().replace(/\s*\/\s*/g, "/");
    for (const variant of Array.from(variants)) {
      const regex = new RegExp(
        `(?<![a-z0-9])${escapeRegExp(variant)}(?![a-z0-9])`,
        "i"
      );
      if (regex.test(lowerHay)) {
        return true;
      }
    }
  }

  return false;
}

function cleanWordToken(raw: string): string {
  return raw
    .replace(/^[("'“‘[\]]+/, "")
    .replace(/[)"'”’\].,!?;:]+$/, "")
    .replace(/['’](?:s|ll|ve|re|d|m)$/i, "");
}

function isSentenceEndBoundary(before: string): boolean {
  const trimmed = before.trimEnd();
  const tailMatch = trimmed.match(/([A-Za-z0-9.]+)$/);
  const tail = tailMatch ? tailMatch[1].toLowerCase() : "";
  if (!tail) return true;

  // Avoid splitting common dotted terms or tech tokens
  if (
    tail === "e.g" ||
    tail === "i.e" ||
    tail === "dr" ||
    tail === "mr" ||
    tail === "ms" ||
    tail === "b.tech" ||
    tail === "m.tech" ||
    tail === "u.s"
  ) {
    return false;
  }

  // Single initial like "A." or version/decimal numbers like "3." inside numbers handled separately
  if (/^\d+$/.test(tail)) return false;
  return true;
}

/**
 * Splits email body or arbitrary text into trimmed sentences/lines while preserving
 * dotted tech terms like Next.js, Node.js, composio.dev, B.Tech, and decimals.
 */
export function splitIntoSentences(text: string): string[] {
  const lines = text
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const sentences: string[] = [];

  for (const line of lines) {
    let start = 0;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch !== "." && ch !== "!" && ch !== "?") continue;

      // Require whitespace after punctuation (so Next.js or composio.dev does not split)
      const nextChar = line[i + 1];
      if (nextChar !== undefined && !/\s/.test(nextChar)) continue;

      if (ch === "." && !isSentenceEndBoundary(line.slice(start, i))) {
        continue;
      }

      const segment = line.slice(start, i + 1).trim();
      if (segment) sentences.push(segment);
      start = i + 1;
    }

    const tail = line.slice(start).trim();
    if (tail) sentences.push(tail);
  }

  return sentences;
}

export function extractNumericTokens(text: string): string[] {
  const scrubbed = text.replace(SCHEDULING_ASK_EXEMPTION, " ");
  const found = new Set<string>();

  const digitRe = /(?<![a-zA-Z0-9])\d+(?:[.,]\d+)?/g;
  let digitMatch: RegExpExecArray | null;
  while ((digitMatch = digitRe.exec(scrubbed)) !== null) {
    found.add(digitMatch[0]);
  }

  const wordCountRe = new RegExp(WORD_COUNT_PATTERN.source, "gi");
  let wordMatch: RegExpExecArray | null;
  while ((wordMatch = wordCountRe.exec(scrubbed)) !== null) {
    const word = wordMatch[1].toLowerCase();
    const numeric = WRITTEN_NUMBER_VALUE[word];
    if (numeric) {
      found.add(`${wordMatch[0]} (${numeric})`);
    }
  }

  return Array.from(found);
}

function numberAppearsInTexts(numToken: string, allowedTexts: string[]): boolean {
  const parenMatch = numToken.match(/\((\d+)\)$/);
  if (parenMatch) {
    const rawPhrase = numToken.replace(/\s*\(\d+\)$/, "");
    const digits = parenMatch[1];
    return (
      phraseInTexts(rawPhrase, allowedTexts) ||
      allowedTexts.some((txt) =>
        new RegExp(`(?<!\\d)${escapeRegExp(digits)}(?!\\d)`).test(txt)
      )
    );
  }

  const normalizedNum = numToken.replace(/,/g, "");
  return allowedTexts.some((txt) => {
    const cleanHay = txt.replace(/,/g, "");
    return new RegExp(`(?<!\\d)${escapeRegExp(normalizedNum)}(?!\\d)`).test(
      cleanHay
    );
  });
}

function isEntityCandidateWord(word: string, indexInSentence: number, totalWords: number): boolean {
  if (!word) return false;
  const lower = word.toLowerCase();
  if (COMMON_CAPITALIZED_WORDS.has(lower)) return false;

  const looksCapitalized =
    CAPITALIZED_WORD_RE.test(word) || MULTI_CAPS_RE.test(word);
  if (!looksCapitalized) return false;

  // Ignore pure sentence-initial ordinary single words unless it's an acronym, multi-cap tech term,
  // or part of a following multi-word entity checked below.
  if (
    indexInSentence === 0 &&
    !ALL_CAPS_RE.test(word) &&
    !MULTI_CAPS_RE.test(word) &&
    !word.includes(".")
  ) {
    // Allow sentence-initial only when explicitly part of multi-word phrase (handled in grouping)
    void totalWords;
    return false;
  }

  return true;
}

export function extractCapitalizedEntities(
  text: string,
  options: { allowSentenceInitialIfPhrase?: boolean } = {}
): string[] {
  const allowPhraseStart = options.allowSentenceInitialIfPhrase ?? true;
  const rawTokens = text.split(/\s+/).filter(Boolean);
  const words = rawTokens.map(cleanWordToken);
  const breaksAfter = rawTokens.map((tok) =>
    /(?:['’](?:s|ll|ve|re|d|m)|[.,!?;:)\]])$/i.test(tok)
  );
  const entities: string[] = [];

  let i = 0;
  while (i < words.length) {
    const word = words[i];
    if (!word) {
      i++;
      continue;
    }

    const isAllCapsOrTech =
      ALL_CAPS_RE.test(word) || MULTI_CAPS_RE.test(word) || word.includes(".");
    const isInitialCap = CAPITALIZED_WORD_RE.test(word);
    const inStoplist = COMMON_CAPITALIZED_WORDS.has(word.toLowerCase());

    const canStartMultiWordAtZero =
      i === 0 &&
      allowPhraseStart &&
      isInitialCap &&
      !inStoplist &&
      !breaksAfter[i] &&
      i + 1 < words.length &&
      CAPITALIZED_WORD_RE.test(words[i + 1]) &&
      !COMMON_CAPITALIZED_WORDS.has(words[i + 1].toLowerCase());

    if (
      canStartMultiWordAtZero ||
      isEntityCandidateWord(word, i, words.length)
    ) {
      const group: string[] = [word];
      let j = i + 1;
      while (!breaksAfter[j - 1] && j < words.length) {
        const nextWord = words[j];
        if (
          nextWord &&
          !COMMON_CAPITALIZED_WORDS.has(nextWord.toLowerCase()) &&
          (CAPITALIZED_WORD_RE.test(nextWord) ||
            MULTI_CAPS_RE.test(nextWord) ||
            ALL_CAPS_RE.test(nextWord))
        ) {
          group.push(nextWord);
          j++;
        } else {
          break;
        }
      }
      entities.push(group.join(" "));
      i = j;
      continue;
    }

    void isAllCapsOrTech;
    i++;
  }

  return Array.from(new Set(entities));
}

function checkSentenceContent(
  text: string,
  sentenceIndex: number,
  allowedTexts: string[],
  evidenceTextsForToneRules: string[],
  flags: ClaimFlag[],
  options: { skipTitleCaseWords?: boolean } = {}
): void {
  // Rule b / d: unsupported numbers
  for (const numToken of extractNumericTokens(text)) {
    if (!numberAppearsInTexts(numToken, allowedTexts)) {
      flags.push({
        sentence_index: sentenceIndex,
        type: "unsupported number",
        detail: `Number "${numToken}" does not appear in any cited evidence.`,
      });
    }
  }

  // Rule c / d: unsupported proper nouns / capitalized entities
  const entities = extractCapitalizedEntities(text, {
    allowSentenceInitialIfPhrase: !options.skipTitleCaseWords,
  });
  for (const entity of entities) {
    if (
      options.skipTitleCaseWords &&
      entity
        .split(/\s+/)
        .every((part) => SUBJECT_TITLECASE_STOPWORDS.has(part.toLowerCase()))
    ) {
      continue;
    }

    if (phraseInTexts(entity, allowedTexts)) {
      continue;
    }

    // Split multi-word groups only if all parts are backed; otherwise keep clear signal
    const parts = entity.split(/\s+/);
    if (
      parts.length > 1 &&
      parts.every(
        (part) =>
          COMMON_CAPITALIZED_WORDS.has(part.toLowerCase()) ||
          (options.skipTitleCaseWords &&
            SUBJECT_TITLECASE_STOPWORDS.has(part.toLowerCase())) ||
          phraseInTexts(part, allowedTexts)
      )
    ) {
      continue;
    }

    flags.push({
      sentence_index: sentenceIndex,
      type: "unsupported entity",
      detail: `Entity "${entity}" does not appear in cited evidence or allowed names.`,
    });
  }

  // Rule e: unbacked flattery / superlatives
  for (const rule of FLATTERY_PATTERNS) {
    const match = text.match(rule.regex);
    if (match && !phraseInTexts(match[0], evidenceTextsForToneRules)) {
      flags.push({
        sentence_index: sentenceIndex,
        type: "unsupported flattery",
        detail: `Unbacked praise or superlative ("${match[0]}").`,
      });
    }
  }

  // Rule f: false relationship / mutual-connection claims
  for (const rule of RELATIONSHIP_PATTERNS) {
    const match = text.match(rule.regex);
    if (match && !phraseInTexts(match[0], evidenceTextsForToneRules)) {
      flags.push({
        sentence_index: sentenceIndex,
        type: "false relationship",
        detail: `Unsupported relationship or mutual-connection claim ("${match[0]}").`,
      });
    }
  }
}

/**
 * Pure deterministic claim guard runnable on server and client.
 * Accepts either a StructuredDraft or edited free-text body.
 */
export function checkDraft(
  draft: StructuredDraft | string,
  evidence: EvidenceRef[],
  allowedNames: string[] = []
): ClaimCheckResult {
  const flags: ClaimFlag[] = [];
  const evidenceMap = new Map<string, EvidenceRef>(
    evidence.map((item) => [item.id, item])
  );
  const allEvidenceTexts = evidence.map((item) => item.text);
  const cleanAllowedNames = allowedNames
    .map((name) => name.trim())
    .filter(Boolean);

  if (typeof draft === "string") {
    const sentences = splitIntoSentences(draft);
    const fullAllowedTexts = [...allEvidenceTexts, ...cleanAllowedNames];
    sentences.forEach((sentenceText, index) => {
      checkSentenceContent(
        sentenceText,
        index,
        fullAllowedTexts,
        allEvidenceTexts,
        flags
      );
    });

    return {
      ok: flags.length === 0,
      flags,
    };
  }

  const structured: DraftSentence[] = draft.sentences ?? [];
  const fullAllowedTexts = [...allEvidenceTexts, ...cleanAllowedNames];

  if (draft.subject?.trim()) {
    // Check subject line numbers, flattery, relationship claims, and mid-subject entities
    checkSentenceContent(
      draft.subject.trim(),
      -1,
      fullAllowedTexts,
      allEvidenceTexts,
      flags,
      { skipTitleCaseWords: true }
    );
  }

  structured.forEach((sentence, index) => {
    const subSentences = splitIntoSentences(sentence.text);
    const segments = subSentences.length > 0 ? subSentences : [sentence.text];

    if (sentence.kind === "neutral") {
      // Rule d: neutral sentences may ONLY use allowedNames (no facts, numbers, or external entities)
      for (const segment of segments) {
        checkSentenceContent(segment, index, cleanAllowedNames, [], flags);
      }
      return;
    }

    // Rule a: every claim sentence must cite at least one known evidence id
    const citedItems: EvidenceRef[] = [];
    if (!sentence.evidence_ids || sentence.evidence_ids.length === 0) {
      flags.push({
        sentence_index: index,
        type: "unknown evidence",
        detail: "Claim sentence must cite at least one evidence ID.",
      });
    } else {
      for (const id of sentence.evidence_ids) {
        const item = evidenceMap.get(id);
        if (!item) {
          flags.push({
            sentence_index: index,
            type: "unknown evidence",
            detail: `Unknown evidence ID "${id}".`,
          });
        } else {
          citedItems.push(item);
        }
      }
    }

    const citedTexts = citedItems.map((item) => item.text);
    const allowedTextsForClaim = [...citedTexts, ...cleanAllowedNames];
    for (const segment of segments) {
      checkSentenceContent(
        segment,
        index,
        allowedTextsForClaim,
        citedTexts,
        flags
      );
    }
  });

  return {
    ok: flags.length === 0,
    flags,
  };
}
