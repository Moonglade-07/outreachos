import type {
  ClaimCheckResult,
  ClaimFlag,
  DraftSentence,
  EvidenceRef,
  StructuredDraft,
} from "./draft-types.ts";

export interface CheckDraftOptions {
  userName?: string;
  founderName?: string;
  startupName?: string;
}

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

function splitNameTokens(rawName?: string): string[] {
  if (!rawName?.trim()) return [];
  const out = new Set<string>([rawName.trim()]);
  for (const part of rawName.trim().split(/\s+/)) {
    const cleaned = part.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, "");
    if (cleaned.length >= 2) out.add(cleaned);
  }
  return Array.from(out);
}

const SHARED_WE_BOTH_RE = /\bwe\s+both\b/i;

/**
 * First-person attribution detector (Rule 1a):
 * Matches standalone "I" / "I'm" / "I've" / "I'd" / "I'll" (case-sensitive)
 * or "my" / "me" (case-insensitive).
 */
export function isFirstPersonSentence(text: string): boolean {
  return (
    /(?:^|[\s("“‘])I(?:\s|['’](?:m|ve|d|ll)\b|[,!?;:.]|$)/.test(text) ||
    /\b(?:my|me)\b/i.test(text)
  );
}

/**
 * Second-person attribution detector (Rule 1b).
 */
export function isSecondPersonSentence(text: string): boolean {
  return /\b(?:you|you're|you've|you'd|you'll|your|yours)\b/i.test(text);
}

/**
 * Regex-based subject/verb patterns for Rule 1c (shared-pair misattribution).
 * Limits: these lightweight surface regexes assume the company, founder, or shared
 * entity immediately precedes the verb phrase ("has", "is known for", "has a strong
 * background", "is strong in"); complex passive voices or long relative clauses between
 * subject and verb are outside scope without a full dependency parser.
 */
const SHARED_PAIR_MISATTRIBUTION_VERBS =
  "(?:has\\s+a\\s+strong\\s+background(?:\\s+in)?|is\\s+strong\\s+in|is\\s+known\\s+for|has(?!\\s+(?:not\\s+)?been\\s+explored))";

function hasSharedPairMisattribution(
  text: string,
  subjectCandidates: string[],
  sharedFactTexts: string[]
): string | null {
  const uniqueSubjects = Array.from(
    new Set(subjectCandidates.map((s) => s.trim()).filter((s) => s.length >= 2))
  );
  if (uniqueSubjects.length === 0) return null;

  const subjectAlternation = uniqueSubjects.map(escapeRegExp).join("|");
  const pattern = new RegExp(
    `\\b(${subjectAlternation})\\b[^.!?]{0,40}?\\b(${SHARED_PAIR_MISATTRIBUTION_VERBS})\\b([^.!?]*)`,
    "i"
  );
  const match = text.match(pattern);
  if (!match) return null;

  const tailText = `${match[1]} ${match[3] ?? ""}`;
  const mentionsSharedFact =
    sharedFactTexts.length === 0 ||
    sharedFactTexts.some((fact) => phraseInTexts(fact, [text]) && tailText.length >= 0);

  if (mentionsSharedFact) {
    return `"${match[1]} ${match[2]}" states a shared fact as belonging to the company/target alone.`;
  }
  return null;
}

function checkAttributedContent(
  text: string,
  sentenceIndex: number,
  primaryAllowedTexts: string[],
  otherSideTexts: string[],
  toneEvidenceTexts: string[],
  flags: ClaimFlag[],
  wrongPersonContextLabel: string
): void {
  // Check numbers against primary allowed pool first; attribute wrong-side matches specifically
  for (const numToken of extractNumericTokens(text)) {
    if (numberAppearsInTexts(numToken, primaryAllowedTexts)) {
      continue;
    }
    if (numberAppearsInTexts(numToken, otherSideTexts)) {
      flags.push({
        sentence_index: sentenceIndex,
        type: "claim attributed to wrong person",
        detail: `Number "${numToken}" belongs to ${wrongPersonContextLabel}, not cited side evidence.`,
      });
    } else {
      flags.push({
        sentence_index: sentenceIndex,
        type: "unsupported number",
        detail: `Number "${numToken}" does not appear in any cited evidence.`,
      });
    }
  }

  // Check capitalized entities against primary allowed pool first; flag wrong-side matches
  const entities = extractCapitalizedEntities(text, {
    allowSentenceInitialIfPhrase: true,
  });
  for (const entity of entities) {
    if (phraseInTexts(entity, primaryAllowedTexts)) {
      continue;
    }

    const parts = entity.split(/\s+/);
    if (
      parts.length > 1 &&
      parts.every(
        (part) =>
          COMMON_CAPITALIZED_WORDS.has(part.toLowerCase()) ||
          phraseInTexts(part, primaryAllowedTexts)
      )
    ) {
      continue;
    }

    if (phraseInTexts(entity, otherSideTexts)) {
      flags.push({
        sentence_index: sentenceIndex,
        type: "claim attributed to wrong person",
        detail: `Entity "${entity}" belongs to ${wrongPersonContextLabel}.`,
      });
    } else {
      flags.push({
        sentence_index: sentenceIndex,
        type: "unsupported entity",
        detail: `Entity "${entity}" does not appear in cited evidence or allowed names.`,
      });
    }
  }

  for (const rule of FLATTERY_PATTERNS) {
    const match = text.match(rule.regex);
    if (match && !phraseInTexts(match[0], toneEvidenceTexts)) {
      flags.push({
        sentence_index: sentenceIndex,
        type: "unsupported flattery",
        detail: `Unbacked praise or superlative ("${match[0]}").`,
      });
    }
  }

  for (const rule of RELATIONSHIP_PATTERNS) {
    const match = text.match(rule.regex);
    if (match && !phraseInTexts(match[0], toneEvidenceTexts)) {
      flags.push({
        sentence_index: sentenceIndex,
        type: "false relationship",
        detail: `Unsupported relationship or mutual-connection claim ("${match[0]}").`,
      });
    }
  }
}

const GREETING_LINE_RE =
  /^(?:hi|hello|hey|dear)\s+([A-Za-z][A-Za-z\s.'-]{0,48}?)[,!.]?\s*$/i;

function checkGreetingSentence(
  firstSentence: string | undefined,
  options: CheckDraftOptions,
  cleanAllowedNames: string[]
): ClaimFlag | null {
  const trimmed = firstSentence?.trim() ?? "";
  const founderFirst = options.founderName?.trim().split(/\s+/)[0] ?? "";
  const userTokens = splitNameTokens(options.userName);

  if (founderFirst) {
    const strictFounderGreeting = new RegExp(
      `^(?:Hi|Hello)\\s+${escapeRegExp(founderFirst)}[,!.]?\\s*$`,
      "i"
    );
    if (!strictFounderGreeting.test(trimmed)) {
      return {
        sentence_index: 0,
        type: "greeting does not address the founder",
        detail: `First sentence must greet the founder ("Hi ${founderFirst}," or "Hello ${founderFirst},").`,
      };
    }
    return null;
  }

  // Fallback check if founderName wasn't provided but sentence 0 is an explicit greeting
  const greetingMatch = trimmed.match(GREETING_LINE_RE);
  if (greetingMatch) {
    const addressed = greetingMatch[1].trim();
    const addressedUser = userTokens.some(
      (tok) =>
        tok.toLowerCase() === addressed.toLowerCase() ||
        addressed.toLowerCase().includes(tok.toLowerCase())
    );
    if (addressedUser) {
      return {
        sentence_index: 0,
        type: "greeting does not address the founder",
        detail: `Greeting "${trimmed}" addresses the sender instead of the founder.`,
      };
    }

    const startupTokens = splitNameTokens(options.startupName);
    const addressedStartup = startupTokens.some(
      (tok) => tok.toLowerCase() === addressed.toLowerCase()
    );
    if (addressedStartup) {
      return {
        sentence_index: 0,
        type: "greeting does not address the founder",
        detail: `Greeting "${trimmed}" addresses the startup instead of the founder.`,
      };
    }
    void cleanAllowedNames;
  }

  return null;
}

/**
 * Pure deterministic claim guard runnable on server and client.
 * Accepts either a StructuredDraft or edited free-text body.
 */
export function checkDraft(
  draft: StructuredDraft | string,
  evidence: EvidenceRef[],
  allowedNames: string[] = [],
  options: CheckDraftOptions = {}
): ClaimCheckResult {
  const flags: ClaimFlag[] = [];
  const evidenceMap = new Map<string, EvidenceRef>(
    evidence.map((item) => [item.id, item])
  );
  const allEvidenceTexts = evidence.map((item) => item.text);
  const userEvidence = evidence.filter((item) => item.side === "user");
  const targetEvidence = evidence.filter((item) => item.side !== "user");
  const userEvidenceTexts = userEvidence.map((item) => item.text);
  const targetEvidenceTexts = targetEvidence.map((item) => item.text);

  const cleanAllowedNames = allowedNames
    .map((name) => name.trim())
    .filter(Boolean);

  // For Rule 1a (first-person), restrict names strictly to user's own name when known
  const explicitUserNames = splitNameTokens(options.userName);
  const userAllowedNames =
    explicitUserNames.length > 0
      ? explicitUserNames
      : cleanAllowedNames.filter(
          (name) =>
            !splitNameTokens(options.founderName).includes(name) &&
            !splitNameTokens(options.startupName).includes(name)
        );

  const targetNamesForMisattribution = Array.from(
    new Set([
      ...splitNameTokens(options.startupName),
      ...splitNameTokens(options.founderName),
      ...cleanAllowedNames.filter((n) => !explicitUserNames.includes(n)),
    ])
  );

  if (typeof draft === "string") {
    const sentences = splitIntoSentences(draft);
    const greetingFlag = checkGreetingSentence(
      sentences[0],
      options,
      cleanAllowedNames
    );
    if (greetingFlag) {
      flags.push(greetingFlag);
    }

    const fullAllowedTexts = [...allEvidenceTexts, ...cleanAllowedNames];
    const sharedFacts = userEvidenceTexts.filter((txt) =>
      targetEvidenceTexts.some(
        (t) => phraseInTexts(txt, [t]) || phraseInTexts(t, [txt])
      )
    );

    sentences.forEach((sentenceText, index) => {
      if (isFirstPersonSentence(sentenceText)) {
        if (SHARED_WE_BOTH_RE.test(sentenceText)) {
          // Shared "I noticed we both..." observation: every claim entity/number must exist on BOTH user and target sides
          checkAttributedContent(
            sentenceText,
            index,
            [...userEvidenceTexts, ...userAllowedNames],
            [...targetEvidenceTexts, ...targetNamesForMisattribution],
            userEvidenceTexts,
            flags,
            "founder/startup evidence (both profiles must contain shared fact)"
          );
          checkSentenceContent(
            sentenceText,
            index,
            [...targetEvidenceTexts, ...cleanAllowedNames],
            targetEvidenceTexts,
            flags
          );
          return;
        }
        // Rule 1d + 1a: free-text first-person sentences allow ONLY ALL user-side evidence + user's own name
        checkAttributedContent(
          sentenceText,
          index,
          [...userEvidenceTexts, ...userAllowedNames],
          [...targetEvidenceTexts, ...targetNamesForMisattribution],
          userEvidenceTexts,
          flags,
          "founder/startup evidence (not your user facts)"
        );
        return;
      }

      if (isSecondPersonSentence(sentenceText)) {
        // Rule 1b on free text: "your <user-only fact>" is flagged
        for (const uItem of userEvidence) {
          const appearsOnTarget =
            phraseInTexts(uItem.text, targetEvidenceTexts) ||
            phraseInTexts(uItem.text, cleanAllowedNames);
          if (!appearsOnTarget) {
            const possessiveRe = new RegExp(
              `\\b(?:you|you're|you've|your|yours)\\b[^.!?]{0,40}?${escapeRegExp(uItem.text)}`,
              "i"
            );
            if (possessiveRe.test(sentenceText)) {
              flags.push({
                sentence_index: index,
                type: "claim attributed to wrong person",
                detail: `User-side fact "${uItem.text}" is attributed to the founder via second person.`,
              });
            }
          }
        }
        checkAttributedContent(
          sentenceText,
          index,
          [...targetEvidenceTexts, ...cleanAllowedNames],
          userEvidenceTexts,
          targetEvidenceTexts,
          flags,
          "user evidence (not founder/startup facts)"
        );
        return;
      }

      // Third-person free-text check against full registry
      checkSentenceContent(
        sentenceText,
        index,
        fullAllowedTexts,
        allEvidenceTexts,
        flags
      );

      if (sharedFacts.length > 0) {
        const misattributed = hasSharedPairMisattribution(
          sentenceText,
          targetNamesForMisattribution,
          sharedFacts
        );
        if (misattributed) {
          flags.push({
            sentence_index: index,
            type: "claim attributed to wrong person",
            detail: misattributed,
          });
        }
      }
    });

    return {
      ok: flags.length === 0,
      flags,
    };
  }

  const structured: DraftSentence[] = draft.sentences ?? [];
  const fullAllowedTexts = [...allEvidenceTexts, ...cleanAllowedNames];

  const greetingFlag = checkGreetingSentence(
    structured[0]?.text,
    options,
    cleanAllowedNames
  );
  if (greetingFlag) {
    flags.push(greetingFlag);
  }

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

    const citedUserItems = citedItems.filter((item) => item.side === "user");
    const citedTargetItems = citedItems.filter((item) => item.side !== "user");
    const citedTexts = citedItems.map((item) => item.text);
    const citedUserTexts = citedUserItems.map((item) => item.text);
    const citedTargetTexts = citedTargetItems.map((item) => item.text);

    for (const segment of segments) {
      const firstPerson = isFirstPersonSentence(segment);
      const secondPerson = isSecondPersonSentence(segment);

      if (firstPerson) {
        if (
          SHARED_WE_BOTH_RE.test(segment) &&
          citedUserItems.length > 0 &&
          citedTargetItems.length > 0
        ) {
          // Shared pair framed as "I noticed/saw we both...": entities must exist in user AND target cited evidence
          checkAttributedContent(
            segment,
            index,
            [...citedUserTexts, ...userAllowedNames],
            [...targetEvidenceTexts, ...targetNamesForMisattribution],
            citedUserTexts,
            flags,
            "founder/startup evidence (shared 'we both' claims must match your user facts too)"
          );
          checkSentenceContent(
            segment,
            index,
            [...citedTargetTexts, ...cleanAllowedNames],
            citedTargetTexts,
            flags
          );
          continue;
        }

        // Rule 1a: First-person claim sentences may only cite u: evidence
        if (citedTargetItems.length > 0) {
          flags.push({
            sentence_index: index,
            type: "claim attributed to wrong person",
            detail: `First-person claim cites non-user evidence (${citedTargetItems
              .map((i) => i.id)
              .join(", ")}). Only u: evidence is allowed for first-person claims.`,
          });
        }

        checkAttributedContent(
          segment,
          index,
          [...citedUserTexts, ...userAllowedNames],
          [
            ...citedTargetTexts,
            ...targetEvidenceTexts,
            ...targetNamesForMisattribution,
          ],
          citedUserTexts,
          flags,
          "founder/startup evidence (first-person claims must come from user u: evidence)"
        );
        continue;
      }

      if (secondPerson) {
        // Rule 1b: Second-person ("you"/"your") claims may only cite f:/s: evidence for facts about them
        if (citedUserItems.length > 0) {
          flags.push({
            sentence_index: index,
            type: "claim attributed to wrong person",
            detail: `Second-person claim cites user-side evidence (${citedUserItems
              .map((i) => i.id)
              .join(", ")}). Facts about the founder/startup must cite f:/s: evidence.`,
          });
        }

        for (const uItem of userEvidence) {
          if (!phraseInTexts(uItem.text, citedTargetTexts)) {
            const possessiveRe = new RegExp(
              `\\b(?:you|you're|you've|your|yours)\\b[^.!?]{0,40}?${escapeRegExp(uItem.text)}`,
              "i"
            );
            if (possessiveRe.test(segment)) {
              flags.push({
                sentence_index: index,
                type: "claim attributed to wrong person",
                detail: `User-side fact "${uItem.text}" is attributed to the founder via second person.`,
              });
            }
          }
        }

        checkAttributedContent(
          segment,
          index,
          [...citedTargetTexts, ...cleanAllowedNames],
          [...citedUserTexts, ...userEvidenceTexts],
          citedTargetTexts,
          flags,
          "user evidence (second-person claims cannot attribute user-only facts to the founder)"
        );
        continue;
      }

      // Rule 1c: Third-person sentence citing a shared pair (u: + f:/s:)
      if (citedUserItems.length > 0 && citedTargetItems.length > 0) {
        const subjectCandidates = [
          ...targetNamesForMisattribution,
          ...citedItems.map((i) => i.text),
        ];
        const misattributed = hasSharedPairMisattribution(
          segment,
          subjectCandidates,
          citedItems.map((i) => i.text)
        );
        if (misattributed) {
          flags.push({
            sentence_index: index,
            type: "claim attributed to wrong person",
            detail: misattributed,
          });
        }
      }

      const allowedTextsForClaim = [...citedTexts, ...cleanAllowedNames];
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
