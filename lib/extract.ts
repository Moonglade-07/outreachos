import { z } from "zod";
import { db } from "../db/index.ts";
import { FACT_TYPES, founders, startups, type FactType } from "../db/schema.ts";
import {
  OLLAMA_EXTRACT_TIMEOUT_MS,
  OLLAMA_MODEL,
  OLLAMA_URL,
  isLocalModelDisabled,
} from "./config.ts";

export interface ExtractedFact {
  type: FactType;
  value: string;
  source_snippet: string;
}

export interface DbVocabulary {
  institutions: string[];
  companies: string[];
  skillsAndInterests: string[];
}

export interface ExtractFactsOptions {
  ollamaUrl?: string;
  model?: string;
  timeoutMs?: number;
  vocabulary?: DbVocabulary;
  disableLlm?: boolean;
}

export interface ExtractFactsWithMetaResult {
  facts: ExtractedFact[];
  method: "ollama" | "heuristic" | "empty";
  durationMs: number;
}

const rawFactSchema = z.object({
  type: z.enum(FACT_TYPES),
  value: z.string().trim().min(1).max(160),
  source_snippet: z.string().trim().min(1).max(320),
});

const ollamaPayloadSchema = z.union([
  z.object({ facts: z.array(rawFactSchema) }),
  z.array(rawFactSchema),
]);

interface CanonicalInstitutionRule {
  canonical: string;
  pattern: RegExp;
}

const CANONICAL_INSTITUTIONS: CanonicalInstitutionRule[] = [
  {
    canonical: "IIT Bombay",
    pattern:
      /(?:\b(?:indian\s+institute\s+of\s+technology(?:\s*\(iit\))?[\s,.-]*bombay)\b|\biit[\s,.-]*bombay(?:\s*\(\s*iitb\s*\))?|\biitb\b)/gi,
  },
  {
    canonical: "IIT Delhi",
    pattern:
      /(?:\b(?:indian\s+institute\s+of\s+technology(?:\s*\(iit\))?[\s,.-]*delhi)\b|\biit[\s,.-]*delhi(?:\s*\(\s*iitd\s*\))?|\biitd\b)/gi,
  },
  {
    canonical: "IIT Madras",
    pattern:
      /(?:\b(?:indian\s+institute\s+of\s+technology(?:\s*\(iit\))?[\s,.-]*madras)\b|\biit[\s,.-]*madras(?:\s*\(\s*iitm\s*\))?|\biitm\b)/gi,
  },
  {
    canonical: "IIT Kanpur",
    pattern:
      /(?:\b(?:indian\s+institute\s+of\s+technology(?:\s*\(iit\))?[\s,.-]*kanpur)\b|\biit[\s,.-]*kanpur(?:\s*\(\s*iitk\s*\))?|\biitk\b)/gi,
  },
  {
    canonical: "IIT Kharagpur",
    pattern:
      /(?:\b(?:indian\s+institute\s+of\s+technology(?:\s*\(iit\))?[\s,.-]*kharagpur)\b|\biit[\s,.-]*kharagpur(?:\s*\(\s*iitkgp\s*\))?|\biitkgp\b)/gi,
  },
  {
    canonical: "IIT Roorkee",
    pattern:
      /(?:\b(?:indian\s+institute\s+of\s+technology(?:\s*\(iit\))?[\s,.-]*roorkee)\b|\biit[\s,.-]*roorkee(?:\s*\(\s*iitr\s*\))?|\biitr\b)/gi,
  },
  {
    canonical: "IIT Guwahati",
    pattern:
      /(?:\b(?:indian\s+institute\s+of\s+technology(?:\s*\(iit\))?[\s,.-]*guwahati)\b|\biit[\s,.-]*guwahati(?:\s*\(\s*iitg\s*\))?|\biitg\b)/gi,
  },
  {
    canonical: "IIT Hyderabad",
    pattern:
      /(?:\b(?:indian\s+institute\s+of\s+technology(?:\s*\(iit\))?[\s,.-]*hyderabad)\b|\biit[\s,.-]*hyderabad(?:\s*\(\s*iith\s*\))?|\biith\b)/gi,
  },
  {
    canonical: "IIT BHU",
    pattern:
      /(?:\b(?:indian\s+institute\s+of\s+technology(?:\s*\(bhu\))?[\s,.-]*(?:varanasi|bhu))\b|\biit[\s,.-]*\(?bhu\)?(?:\s+varanasi)?)/gi,
  },
  {
    canonical: "BITS Pilani",
    pattern:
      /(?:\bbirla\s+institute\s+of\s+technology\s*(?:&|and)\s*science[\s,.-]*pilani\b|\bbits[\s,.-]*pilani\b)/gi,
  },
  {
    canonical: "NIT Trichy",
    pattern:
      /(?:\bnational\s+institute\s+of\s+technology[\s,.-]*(?:tiruchirappalli|trichy)\b|\bnit[\s,.-]*(?:trichy|tiruchirappalli)(?:\s*\(\s*nitt\s*\))?|\bnitt\b)/gi,
  },
  {
    canonical: "NIT Surathkal",
    pattern:
      /(?:\bnational\s+institute\s+of\s+technology[\s,.-]*(?:karnataka|surathkal)\b|\bnitk?[\s,.-]*surathkal\b|\bnitk\b)/gi,
  },
  {
    canonical: "NIT Warangal",
    pattern:
      /(?:\bnational\s+institute\s+of\s+technology[\s,.-]*warangal\b|\bnit[\s,.-]*warangal\b|\bnitw\b)/gi,
  },
  {
    canonical: "IIIT Hyderabad",
    pattern:
      /(?:\binternational\s+institute\s+of\s+information\s+technology[\s,.-]*hyderabad\b|\biiit[\s,.-]*hyderabad\b|\biiith\b)/gi,
  },
  {
    canonical: "IIIT Bangalore",
    pattern:
      /(?:\binternational\s+institute\s+of\s+information\s+technology[\s,.-]*bangalore\b|\biiit[\s,.-]*bangalore\b|\biiitb\b)/gi,
  },
  {
    canonical: "Delhi Technological University",
    pattern: /\b(?:delhi\s+technological\s+university|dtu)\b/gi,
  },
  {
    canonical: "NSUT",
    pattern:
      /\b(?:netaji\s+subhas\s+university\s+of\s+technology|nsut|nsit)\b/gi,
  },
  {
    canonical: "VIT Vellore",
    pattern: /\b(?:vellore\s+institute\s+of\s+technology|vit\s+vellore)\b/gi,
  },
  {
    canonical: "Manipal Institute of Technology",
    pattern: /\b(?:manipal\s+institute\s+of\s+technology|mit\s+manipal)\b/gi,
  },
  {
    canonical: "Jadavpur University",
    pattern: /\bjadavpur\s+university\b/gi,
  },
  {
    canonical: "Anna University",
    pattern: /\banna\s+university\b/gi,
  },
  {
    canonical: "Ashoka University",
    pattern: /\bashoka\s+university\b/gi,
  },
  {
    canonical: "Plaksha University",
    pattern: /\bplaksha\s+university\b/gi,
  },
  {
    canonical: "IIM Ahmedabad",
    pattern: /\b(?:indian\s+institute\s+of\s+management[\s,.-]*ahmedabad|iim[\s,.-]*ahmedabad|iima)\b/gi,
  },
  {
    canonical: "IIM Bangalore",
    pattern: /\b(?:indian\s+institute\s+of\s+management[\s,.-]*bangalore|iim[\s,.-]*bangalore|iimb)\b/gi,
  },
  {
    canonical: "IIM Calcutta",
    pattern: /\b(?:indian\s+institute\s+of\s+management[\s,.-]*calcutta|iim[\s,.-]*calcutta|iimc)\b/gi,
  },
];

export const TECH_TERMS = [
  // Languages
  "Python",
  "Java",
  "Kotlin",
  "JavaScript",
  "TypeScript",
  "C",
  "C++",
  "C#",
  "Go",
  "Golang",
  "Rust",
  "Swift",
  "Dart",
  "SQL",
  "Scala",
  "Ruby",
  "PHP",
  "R",
  "MATLAB",
  "Bash",
  "Shell",
  "HTML",
  "HTML5",
  "CSS",
  "CSS3",
  "SCSS",
  "Sass",
  "Solidity",
  "GraphQL",
  "XML",
  "JSON",
  "YAML",
  "LaTeX",
  "PowerShell",
  // Web & Backend Frameworks
  "React",
  "React.js",
  "Next.js",
  "Node.js",
  "Express.js",
  "Express",
  "FastAPI",
  "Django",
  "Flask",
  "Spring Boot",
  "Spring",
  "Vue.js",
  "Angular",
  "Svelte",
  "Nuxt.js",
  "Remix",
  "Astro",
  "Tailwind CSS",
  "Bootstrap",
  "Shadcn UI",
  "Material UI",
  "Chakra UI",
  "NestJS",
  "Koa",
  "Hono",
  "Gin",
  "Fiber",
  "Axum",
  "Actix",
  "Tokio",
  "Ruby on Rails",
  "ASP.NET",
  "Laravel",
  "tRPC",
  "REST APIs",
  "REST API",
  "WebSockets",
  "gRPC",
  "WebRTC",
  "Socket.IO",
  "Redux",
  "Zustand",
  // Mobile & Cross-Platform
  "Android",
  "Android SDK",
  "Jetpack Compose",
  "Retrofit",
  "Room",
  "Hilt",
  "Dagger",
  "Coroutines",
  "Kotlin Multiplatform",
  "iOS",
  "SwiftUI",
  "UIKit",
  "Flutter",
  "React Native",
  "Expo",
  "Firebase",
  // Databases & Data Engineering
  "SQLite",
  "PostgreSQL",
  "Postgres",
  "MySQL",
  "MongoDB",
  "Redis",
  "Elasticsearch",
  "DynamoDB",
  "Cassandra",
  "Supabase",
  "Prisma",
  "Drizzle ORM",
  "SQLAlchemy",
  "Mongoose",
  "Firestore",
  "Google BigQuery",
  "BigQuery",
  "Snowflake",
  "Redshift",
  "Apache Spark",
  "PySpark",
  "Apache Kafka",
  "Kafka",
  "Apache Airflow",
  "Airflow",
  "dbt",
  "DuckDB",
  "ClickHouse",
  "Hive",
  "Hadoop",
  "ETL",
  "Looker",
  "Metabase",
  // Data Science, ML & AI
  "Pandas",
  "NumPy",
  "SciPy",
  "Scikit-learn",
  "PyTorch",
  "TensorFlow",
  "Keras",
  "XGBoost",
  "LightGBM",
  "Hugging Face",
  "Transformers",
  "LangChain",
  "LlamaIndex",
  "Ollama",
  "OpenAI API",
  "Anthropic API",
  "RAG",
  "LLMs",
  "NLP",
  "Computer Vision",
  "OpenCV",
  "Matplotlib",
  "Seaborn",
  "Plotly",
  "Jupyter",
  "Streamlit",
  "Gradio",
  "MLflow",
  "Weights & Biases",
  "CUDA",
  "FAISS",
  "ChromaDB",
  "Pinecone",
  "Qdrant",
  "Whisper",
  "ONNX",
  // Cloud, DevOps & Tools
  "AWS",
  "GCP",
  "Google Cloud",
  "Azure",
  "Docker",
  "Kubernetes",
  "Terraform",
  "Ansible",
  "Jenkins",
  "GitHub Actions",
  "CI/CD",
  "Linux",
  "Git",
  "GitHub",
  "Nginx",
  "Vercel",
  "Netlify",
  "Cloudflare",
  "Cloudflare Workers",
  "Prometheus",
  "Grafana",
  "Datadog",
  "Sentry",
  "Postman",
  "Swagger",
  "Google Sheets",
  "Excel",
  "Power BI",
  "Tableau",
  "Figma",
  "Jira",
  "Vite",
  "Webpack",
  "Jest",
  "Playwright",
  "Cypress",
  "Pytest",
] as const;

const SKILL_ALIASES: Record<string, string> = {
  "google bigquery": "BigQuery",
  bigquery: "BigQuery",
  "react.js": "React",
  reactjs: "React",
  react: "React",
  node: "Node.js",
  nodejs: "Node.js",
  "node.js": "Node.js",
  express: "Express.js",
  "express.js": "Express.js",
  postgres: "PostgreSQL",
  postgresql: "PostgreSQL",
  nextjs: "Next.js",
  golang: "Go",
};

const TECH_TERM_MAP = new Map<string, string>(
  TECH_TERMS.map((term) => [term.toLowerCase(), term])
);

const SINGLE_CHAR_TECH = new Set(["c", "r"]);

const MULTI_CHAR_TECH_TERMS = TECH_TERMS.filter(
  (term) => term.length > 1
).sort((a, b) => b.length - a.length);

export const SKILL_STOPWORDS = new Set([
  "engineering",
  "software engineering",
  "design",
  "system design",
  "ui/ux design",
  "development",
  "software development",
  "web development",
  "app development",
  "mobile development",
  "android development",
  "backend development",
  "frontend development",
  "full-stack development",
  "systems",
  "programming",
  "coding",
  "computer science",
  "technology",
  "technologies",
  "tools",
  "frameworks",
  "libraries",
  "languages",
  "databases",
  "concepts",
  "fundamentals",
  "skills",
  "expertise",
  "soft skills",
  "proficiency",
  "problem solving",
  "communication",
  "teamwork",
  "leadership",
  "collaboration",
  "management",
  "operations",
  "innovation",
  "solutions",
  "agile",
  "scrum",
  "debugging",
  "testing",
  "analytics",
  "product",
]);

type CvSection =
  | "none"
  | "education"
  | "experience"
  | "projects"
  | "skills"
  | "interests"
  | "achievements"
  | "profile"
  | "certifications";

const SECTION_HEADINGS: Array<{ section: Exclude<CvSection, "none">; pattern: RegExp }> = [
  {
    section: "education",
    pattern:
      /^(?:#+\s*)?(?:education|academic\s+background|academics|qualifications)\s*:?$/i,
  },
  {
    section: "experience",
    pattern:
      /^(?:#+\s*)?(?:experience|work\s+experience|internships?|employment|career\s+history|work\s+history|positions?\s+of\s+responsibility)\s*:?$/i,
  },
  {
    section: "projects",
    pattern:
      /^(?:#+\s*)?(?:projects?|selected\s+projects?|personal\s+projects?|key\s+projects?|technical\s+projects?|academic\s+projects?|open\s+source)\s*:?$/i,
  },
  {
    section: "skills",
    pattern:
      /^(?:#+\s*)?(?:skills?(?:\s*(?:&|and)\s*(?:expertise|tools))?|technical\s+skills?(?:\s*(?:&|and)\s*tools?)?|core\s+competencies|tech\s+stack|technologies|tools\s*(?:&|and)\s*frameworks)\s*:?$/i,
  },
  {
    section: "achievements",
    pattern:
      /^(?:#+\s*)?(?:achievements?|key\s+achievements?|honors?(?:\s*(?:&|and)\s*awards?)?|awards?|accomplishments?)\s*:?$/i,
  },
  {
    section: "profile",
    pattern:
      /^(?:#+\s*)?(?:profile|summary|professional\s+summary|about(?:\s+me)?|objective|career\s+objective)\s*:?$/i,
  },
  {
    section: "certifications",
    pattern:
      /^(?:#+\s*)?(?:certifications?|certificates?|licenses?\s*(?:&|and)\s*certifications?|courses?\s*(?:&|and)\s*certifications?)\s*:?$/i,
  },
  {
    section: "interests",
    pattern:
      /^(?:#+\s*)?(?:interests?|research\s+interests?|areas?\s+of\s+interest|domain\s+interests?|hobbies(?:\s*(?:&|and)\s*interests?)?|looking\s+for)\s*:?$/i,
  },
];

export function isSectionHeader(value: string): boolean {
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length > 60) return false;
  return SECTION_HEADINGS.some((heading) => heading.pattern.test(cleaned));
}

export function preprocessCvText(rawText: string): string {
  if (!rawText) return "";
  const rawLines = rawText.replace(/\r\n/g, "\n").split("\n");
  const joinedLines: string[] = [];

  for (const rawLine of rawLines) {
    const line = rawLine.replace(/[ \t]+/g, " ").trim();
    if (!line || /^[-_=*~]{3,}$/.test(line)) {
      continue;
    }

    if (joinedLines.length > 0) {
      const prev = joinedLines[joinedLines.length - 1];
      const shouldJoin =
        !isSectionHeader(prev) &&
        !isSectionHeader(line) &&
        !/[.!?:|]$/.test(prev) &&
        !/[|@]/.test(line) &&
        !/\b(?:https?:\/\/|linkedin\.com|github\.com)\b/i.test(line) &&
        /^[a-z]/.test(line) &&
        !/^[•·◦▪▸*-]/.test(line) &&
        !/^[a-z][a-z\s&/+]{1,28}\s*:/.test(line);

      if (shouldJoin) {
        joinedLines[joinedLines.length - 1] = `${prev} ${line}`;
        continue;
      }
    }

    joinedLines.push(line);
  }

  return joinedLines.join("\n");
}

const INLINE_SECTION_PREFIXES: Array<{ section: Exclude<CvSection, "none">; pattern: RegExp }> = [
  { section: "education", pattern: /^(?:education|college|university)\s*:\s*(.+)$/i },
  { section: "experience", pattern: /^(?:experience|internships?|past\s+companies)\s*:\s*(.+)$/i },
  { section: "skills", pattern: /^(?:skills?|technical\s+skills?|tech\s+stack)\s*:\s*(.+)$/i },
  { section: "projects", pattern: /^(?:projects?|proud\s+project)\s*:\s*(.+)$/i },
  { section: "interests", pattern: /^(?:interests?|looking\s+for|why\s+startups)\s*:\s*(.+)$/i },
];

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripLeadingDecorations(value: string): string {
  return value.replace(/^[\s•·◦▪▸*-]+/, "").trim();
}

export function canonicalizeInstitution(value: string): string {
  let result = collapseWhitespace(value);
  for (const rule of CANONICAL_INSTITUTIONS) {
    rule.pattern.lastIndex = 0;
    result = result.replace(rule.pattern, rule.canonical);
  }
  return collapseWhitespace(result);
}

/**
 * Extracts canonical college/institution names from an education string
 * (returning known canonical aliases when matched, or the non-degree institution text).
 */
export function extractCanonicalInstitutions(rawValue: string): string[] {
  const cleaned = collapseWhitespace(rawValue);
  if (!cleaned) return [];

  const found = new Set<string>();
  let remaining = cleaned;

  for (const rule of CANONICAL_INSTITUTIONS) {
    rule.pattern.lastIndex = 0;
    if (rule.pattern.test(remaining)) {
      found.add(rule.canonical);
      rule.pattern.lastIndex = 0;
      remaining = remaining.replace(rule.pattern, " ").trim();
    }
  }

  if (found.size > 0) {
    return Array.from(found);
  }

  const withoutDates = cleaned
    .replace(/\|?\s*(?:cgpa|sgpa|gpa|grade|percentage|marks)\s*:?\s*[\d./%]+.*$/i, "")
    .replace(/\b(?:class\s+of\s+20\d{2}|expected\s+20\d{2}|20\d{2}\s*[-–]\s*(?:20\d{2}|present))\b/gi, "")
    .replace(DEGREE_LINE_REGEX, " ")
    .replace(/[,|;—–-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (withoutDates.length >= 3) {
    return [withoutDates];
  }

  return [];
}

export function hasUnbalancedBrackets(value: string): boolean {
  const stack: string[] = [];
  const pairs: Record<string, string> = { ")": "(", "]": "[" };
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === "(" || ch === "[") {
      stack.push(ch);
    } else if (ch === ")" || ch === "]") {
      if (stack.pop() !== pairs[ch]) {
        return true;
      }
    }
  }
  return stack.length > 0;
}

export function normalizeFactValue(type: FactType, rawValue: string): string {
  let cleaned = stripLeadingDecorations(collapseWhitespace(rawValue));
  cleaned = cleaned.replace(/[,;:\s]+$/, "").trim();
  if (type === "education") {
    cleaned = canonicalizeInstitution(cleaned);
  } else if (type === "skill") {
    cleaned = canonicalizeSkill(cleaned);
  }
  return cleaned;
}

export function deduplicateFacts(facts: ExtractedFact[]): ExtractedFact[] {
  const seen = new Set<string>();
  const result: ExtractedFact[] = [];

  for (const fact of facts) {
    const value = normalizeFactValue(fact.type, fact.value);
    const snippet = fact.source_snippet.trim();
    if (!value || !snippet) continue;
    const key = `${fact.type}:${value.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      type: fact.type,
      value,
      source_snippet: snippet,
    });
  }

  return result;
}

export function isFragmentValue(type: FactType, value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (trimmed.length > 120) return true;
  if (/^[a-z].*\.$/.test(trimmed)) return true;
  if (hasUnbalancedBrackets(trimmed)) return true;

  const isAllowlistedSkill =
    type === "skill" && TECH_TERM_MAP.has(trimmed.toLowerCase());
  if (trimmed.length < 3 && !isAllowlistedSkill) {
    return true;
  }

  return false;
}

const COMPANY_PRODUCT_PHRASES: Array<{ company: string; products: RegExp }> = [
  {
    company: "google",
    products:
      /\bgoogle\s+(?:sheets?|bigquery|cloud|workspace|analytics|colab|drive|play|maps|classroom|forms|docs|slides|meet|ads|tag\s+manager|data\s+studio|looker\s+studio|fonts?|chrome|pay)\b/gi,
  },
  {
    company: "microsoft",
    products:
      /\bmicrosoft\s+(?:excel|word|office|powerpoint|teams|azure|365|power\s+bi|sql\s+server|vs\s+code|visual\s+studio)\b/gi,
  },
];

function isProductFalsePositiveCompany(company: string, snippet: string): boolean {
  const lower = company.toLowerCase();
  for (const entry of COMPANY_PRODUCT_PHRASES) {
    if (entry.company !== lower) continue;
    entry.products.lastIndex = 0;
    const withoutProducts = snippet.replace(entry.products, " ");
    const stillMentionsCompany = new RegExp(
      `(?<![A-Za-z0-9])${escapeRegExp(company)}(?![A-Za-z0-9])`,
      "i"
    ).test(withoutProducts);
    if (!stillMentionsCompany) {
      return true;
    }
  }
  return false;
}

function resolveSectionForSnippet(
  snippet: string,
  preprocessedText: string
): CvSection {
  if (!preprocessedText) return "none";
  const lines = preprocessedText.split("\n");
  let current: CvSection = "none";

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const heading = detectSectionHeading(line);
    if (heading) {
      current = heading;
      continue;
    }
    const inline = detectInlineSection(line);
    const active = inline ? inline.section : current;
    if (line.includes(snippet) || snippet.includes(line)) {
      return active;
    }
  }

  return "none";
}

function sanitizeVerifiedFact(
  fact: ExtractedFact,
  sourceText: string,
  normalizedText: string,
  knownCompanies: string[]
): ExtractedFact | null {
  const snippet = fact.source_snippet.trim();
  const matchesSource =
    Boolean(snippet) &&
    (sourceText.includes(snippet) ||
      (Boolean(normalizedText) && normalizedText.includes(snippet)));
  if (!matchesSource) {
    return null;
  }

  let targetType: FactType = fact.type;
  let value = normalizeFactValue(targetType, fact.value);
  if (!value || isSectionHeader(value)) {
    return null;
  }

  if (targetType === "skill") {
    const snippetSection = resolveSectionForSnippet(snippet, normalizedText);
    const isCourseworkSnippet =
      /^(?:[-•·◦▪*]+\s*)?(?:relevant\s+)?coursework\s*:/i.test(snippet) ||
      (snippetSection === "education" && /coursework/i.test(snippet));

    if (isCourseworkSnippet) {
      targetType = "coursework";
      value = stripLeadingDecorations(collapseWhitespace(fact.value)).replace(/[.]+$/, "").trim();
    } else {
      const fromSkillList =
        snippetSection === "skills" ||
        /^(?:languages?|frameworks?|tools?|databases?|libraries|tech\s*stack)\s*:/i.test(
          snippet
        );
      if (!isValidSkillValue(value, fromSkillList)) {
        return null;
      }
      value = canonicalizeSkill(value);
    }
  } else if (targetType === "company") {
    if (isProductFalsePositiveCompany(value, snippet)) {
      return null;
    }
    const accepted = acceptCompanyCandidate(value, knownCompanies);
    if (!accepted) {
      return null;
    }
    value = accepted;
  } else if (targetType === "project") {
    if (
      LABEL_COLON_LINE.test(value) ||
      BULLET_VERB_LINE.test(value) ||
      /^[•·◦▪▸*-]/.test(value)
    ) {
      return null;
    }
    value = cleanProjectTitle(value);
  }

  if (!value || isSectionHeader(value) || isFragmentValue(targetType, value)) {
    return null;
  }

  return {
    type: targetType,
    value,
    source_snippet: snippet,
  };
}

export function filterVerifiedFacts(
  candidates: ExtractedFact[],
  sourceText: string,
  normalizedText?: string,
  knownCompanies: string[] = []
): ExtractedFact[] {
  const effectiveNormalized = normalizedText ?? preprocessCvText(sourceText);
  const verified: ExtractedFact[] = [];

  for (const fact of candidates) {
    const sanitized = sanitizeVerifiedFact(
      fact,
      sourceText,
      effectiveNormalized,
      knownCompanies
    );
    if (sanitized) {
      verified.push(sanitized);
    }
  }

  return deduplicateFacts(verified);
}

export function loadDbVocabulary(): DbVocabulary {
  const founderRows = db
    .select({
      education: founders.education,
      pastCompanies: founders.pastCompanies,
      skills: founders.skills,
      interests: founders.interests,
    })
    .from(founders)
    .all();

  const startupRows = db
    .select({
      name: startups.name,
      sector: startups.sector,
    })
    .from(startups)
    .all();

  const institutions = new Set<string>();
  const companies = new Set<string>();
  const skillsAndInterests = new Set<string>();

  for (const row of founderRows) {
    if (row.education) {
      for (const rule of CANONICAL_INSTITUTIONS) {
        rule.pattern.lastIndex = 0;
        if (rule.pattern.test(row.education)) {
          institutions.add(rule.canonical);
        }
      }
    }
    for (const company of row.pastCompanies ?? []) {
      const cleaned = collapseWhitespace(company);
      if (cleaned.length >= 2) companies.add(cleaned);
    }
    for (const skill of row.skills ?? []) {
      const cleaned = collapseWhitespace(skill);
      if (cleaned.length >= 2) skillsAndInterests.add(cleaned);
    }
    for (const interest of row.interests ?? []) {
      const cleaned = collapseWhitespace(interest);
      if (cleaned.length >= 2) skillsAndInterests.add(cleaned);
    }
  }

  for (const row of startupRows) {
    const name = collapseWhitespace(row.name);
    if (name.length >= 2) companies.add(name);
    if (row.sector) {
      for (const part of row.sector.split("/")) {
        const cleaned = collapseWhitespace(part);
        if (cleaned.length >= 2 && cleaned.toLowerCase() !== "ai") {
          skillsAndInterests.add(cleaned);
        }
      }
    }
  }

  return {
    institutions: Array.from(institutions),
    companies: Array.from(companies),
    skillsAndInterests: Array.from(skillsAndInterests),
  };
}

const DEFAULT_LLM_SECTIONS: ReadonlySet<CvSection> = new Set<CvSection>([
  "skills",
  "experience",
  "projects",
]);

export function formatSectionLabelledText(
  rawText: string,
  allowedSections?: ReadonlySet<CvSection>
): string {
  const preprocessed = preprocessCvText(rawText);
  if (!preprocessed) return "";

  const lines = preprocessed.split("\n");
  const output: string[] = [];
  let activeSection: CvSection = "none";
  let emittedHeading: CvSection | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const heading = detectSectionHeading(line);
    if (heading) {
      activeSection = heading;
      if (!allowedSections || allowedSections.has(heading)) {
        output.push(`[SECTION: ${heading.toUpperCase()}]`);
        emittedHeading = heading;
      }
      continue;
    }

    if (allowedSections && !allowedSections.has(activeSection)) {
      continue;
    }

    if (emittedHeading !== activeSection && activeSection !== "none") {
      output.push(`[SECTION: ${activeSection.toUpperCase()}]`);
      emittedHeading = activeSection;
    }

    output.push(line);
  }

  return output.join("\n").slice(0, 6_000);
}

function buildExtractionPrompt(sectionLabelledText: string): string {
  const clipped = sectionLabelledText.slice(0, 6_000);
  return [
    "Extract ONLY factual background items that explicitly appear in the Skills, Experience, and Projects sections below.",
    "Do NOT invent, infer, or paraphrase anything outside the text.",
    'Return valid JSON matching this exact schema: {"facts":[{"type":"company"|"skill"|"interest"|"project"|"coursework","value":"string","source_snippet":"exact verbatim substring from the CV line"}]}',
    "Strict rules:",
    '- "type" must be one of: company, skill, interest, project, coursework.',
    "- NEVER emit section headers (EDUCATION, EXPERIENCE, PROJECTS, SKILLS, ACHIEVEMENTS, PROFILE, CERTIFICATIONS) as facts.",
    "- company: ONLY actual employers or organizations worked/interned at under [SECTION: EXPERIENCE]. NEVER treat products or tools as companies (for example, 'Google Sheets', 'Google BigQuery', and 'GCP' are skills/tools, NOT the company 'Google'). NEVER emit job titles ('Intern', 'Trainee', 'Data Engineering Trainee', 'Engineer', 'Developer', 'Analyst') as companies.",
    "- skill: concrete technologies, programming languages, frameworks, libraries, databases, cloud tools only. NEVER emit generic words ('engineering', 'design', 'software engineering', 'development', 'systems', 'proficiency'). Put coursework subjects under 'coursework', not 'skill'.",
    "- project: concise project titles from [SECTION: PROJECTS] or named projects built inside [SECTION: EXPERIENCE]. NEVER emit bullet sentences or 'Languages: ...' lines as projects.",
    '- "source_snippet" MUST be copied character-for-character from a line in the CV.',
    "",
    "CV EXCERPT:",
    clipped,
  ].join("\n");
}

async function extractFactsWithOllama(
  rawText: string,
  preprocessedText: string,
  knownCompanies: string[],
  options: Required<Pick<ExtractFactsOptions, "ollamaUrl" | "model" | "timeoutMs">>
): Promise<ExtractedFact[] | null> {
  const promptInput = formatSectionLabelledText(rawText, DEFAULT_LLM_SECTIONS);
  if (!promptInput.trim()) {
    return null;
  }

  const controller = new AbortController();
  let timerId: ReturnType<typeof setTimeout> | undefined;

  const requestPromise = (async (): Promise<ExtractedFact[] | null> => {
    try {
      const endpoint = `${options.ollamaUrl.replace(/\/+$/, "")}/api/generate`;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          model: options.model,
          prompt: buildExtractionPrompt(promptInput),
          format: "json",
          stream: false,
          options: {
            temperature: 0,
            num_ctx: 2048,
          },
        }),
      });

      if (!response.ok) {
        return null;
      }

      const body = (await response.json()) as { response?: unknown };
      if (typeof body.response !== "string" || !body.response.trim()) {
        return null;
      }

      const parsedJson: unknown = JSON.parse(body.response);
      const parsed = ollamaPayloadSchema.safeParse(parsedJson);
      if (!parsed.success) {
        return null;
      }

      const rawFacts = Array.isArray(parsed.data)
        ? parsed.data
        : parsed.data.facts;
      const verified = filterVerifiedFacts(
        rawFacts,
        rawText,
        preprocessedText,
        knownCompanies
      );
      return verified.length > 0 ? verified : null;
    } catch {
      return null;
    }
  })();

  const timeoutPromise = new Promise<null>((resolve) => {
    timerId = setTimeout(() => {
      controller.abort();
      resolve(null);
    }, options.timeoutMs);
  });

  try {
    return await Promise.race([requestPromise, timeoutPromise]);
  } finally {
    if (timerId !== undefined) {
      clearTimeout(timerId);
    }
  }
}

function matchTechTerm(line: string, term: string): boolean {
  const escaped = escapeRegExp(term);
  const regex = new RegExp(
    `(?<![A-Za-z0-9_+.#-])${escaped}(?![A-Za-z0-9_+#]|\\.[A-Za-z0-9]+)`,
    "i"
  );
  return regex.test(line);
}

export function canonicalizeSkill(token: string): string {
  const cleaned = stripLeadingDecorations(collapseWhitespace(token))
    .replace(/[,;:\s]+$/, "")
    .trim();
  const lower = cleaned.toLowerCase();
  const aliased = SKILL_ALIASES[lower];
  if (aliased) return aliased;
  const known = TECH_TERM_MAP.get(lower);
  return known ?? cleaned;
}

function splitOutsideParentheses(
  input: string,
  separators: Set<string> = new Set([",", "|", ";", "•", "·", "◦", "▪"])
): string[] {
  const parts: string[] = [];
  let parenDepth = 0;
  let bracketDepth = 0;
  let current = "";

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === "(") parenDepth++;
    else if (ch === ")" && parenDepth > 0) parenDepth--;
    else if (ch === "[") bracketDepth++;
    else if (ch === "]" && bracketDepth > 0) bracketDepth--;

    if (parenDepth === 0 && bracketDepth === 0 && separators.has(ch)) {
      const trimmed = current.trim();
      if (trimmed) parts.push(trimmed);
      current = "";
    } else {
      current += ch;
    }
  }

  const tail = current.trim();
  if (tail) parts.push(tail);
  return parts;
}

export function isValidSkillValue(rawValue: string, fromSkillList: boolean): boolean {
  if (hasUnbalancedBrackets(rawValue)) return false;
  const value = canonicalizeSkill(rawValue);
  if (hasUnbalancedBrackets(value)) return false;

  const lower = value.toLowerCase();
  if (!value) return false;
  if (isSectionHeader(value) || SKILL_STOPWORDS.has(lower)) return false;

  const isAllowlisted =
    TECH_TERM_MAP.has(lower) || Object.prototype.hasOwnProperty.call(SKILL_ALIASES, lower);
  if (isAllowlisted) {
    if (SINGLE_CHAR_TECH.has(lower) && !fromSkillList) {
      return false;
    }
    return true;
  }

  if (!fromSkillList) {
    return false;
  }

  if (value.length < 2 || value.length > 48) return false;
  if (value.split(" ").length > 5) return false;
  if (/^[a-z].*[.]$/.test(value)) return false;
  return true;
}

function splitSkillListLine(rawLine: string): {
  kind: "skill" | "coursework";
  tokens: string[];
} {
  const labeledMatch = rawLine.match(
    /^(?:[-•·◦▪*]+\s*)?([A-Za-z0-9 &/+()-]{2,35}):\s*(.+)$/
  );
  let body = rawLine;
  let kind: "skill" | "coursework" = "skill";

  if (labeledMatch) {
    const label = labeledMatch[1].trim().toLowerCase();
    if (/^(?:soft\s+skills|contact|email|phone|links?)$/i.test(label)) {
      return { kind: "skill", tokens: [] };
    }
    if (/^(?:(?:relevant\s+)?coursework|core\s+(?:cs\s+)?subjects?)$/i.test(label)) {
      kind = "coursework";
    }
    body = labeledMatch[2];
  }

  const topChunks = splitOutsideParentheses(body);
  if (kind === "coursework") {
    const courseworkTokens = topChunks
      .map((part) => stripLeadingDecorations(collapseWhitespace(part)).replace(/[.]+$/, "").trim())
      .filter(
        (token) =>
          token.length >= 3 &&
          token.length <= 60 &&
          !hasUnbalancedBrackets(token) &&
          !isSectionHeader(token) &&
          !SKILL_STOPWORDS.has(token.toLowerCase())
      );
    return { kind: "coursework", tokens: courseworkTokens };
  }

  const expanded: string[] = [];
  for (const chunk of topChunks) {
    if (hasUnbalancedBrackets(chunk)) {
      continue;
    }

    const outerInnerMatch = chunk.match(/^([^()]+?)\s*\(([^()]+)\)$/);
    if (outerInnerMatch?.[1] && outerInnerMatch?.[2]) {
      const outer = canonicalizeSkill(outerInnerMatch[1]);
      if (isValidSkillValue(outer, true)) {
        expanded.push(outer);
      }
      for (const innerPart of splitOutsideParentheses(
        outerInnerMatch[2],
        new Set([",", "|", ";", "/"])
      )) {
        const inner = canonicalizeSkill(innerPart);
        if (isValidSkillValue(inner, true)) {
          expanded.push(inner);
        }
      }
      continue;
    }

    const token = canonicalizeSkill(chunk);
    if (isValidSkillValue(token, true)) {
      expanded.push(token);
    }
  }

  return { kind: "skill", tokens: expanded };
}

function extractSkillsFromParentheses(line: string): string[] {
  const results: string[] = [];
  const parenRegex = /\(([^()]{2,140})\)/g;
  let match: RegExpExecArray | null;
  while ((match = parenRegex.exec(line)) !== null) {
    const inner = match[1];
    if (DATE_SPAN_ONLY.test(inner.trim())) continue;
    for (const part of inner.split(/[,|/;]+/)) {
      const candidate = canonicalizeSkill(part);
      if (TECH_TERM_MAP.has(candidate.toLowerCase()) && !SKILL_STOPWORDS.has(candidate.toLowerCase())) {
        results.push(candidate);
      }
    }
  }
  return results;
}

function splitInterestTokens(rawLine: string): string[] {
  const withoutPrefix = rawLine
    .replace(
      /^(?:[-•·◦▪*]+\s*)?(?:interests?|areas?\s+of\s+interest|looking\s+for|why\s+startups)\s*:\s*/i,
      ""
    )
    .trim();

  return withoutPrefix
    .split(/[,|;•·◦▪]+/)
    .map((part) => stripLeadingDecorations(collapseWhitespace(part)))
    .filter((token) => {
      if (token.length < 2 || token.length > 48) return false;
      const words = token.split(" ");
      return words.length <= 5;
    });
}

const DATE_SPAN_OR_MONTH_TAIL =
  /(?:\s*[,|(\-–—]?\s*(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+)?20\d{2}(?:\s*[-–—to]+\s*(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+)?(?:20\d{2}|present|current|ongoing))?\)?\s*)+$/i;

const DATE_SPAN_ONLY =
  /^(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+)?20\d{2}(?:\s*[-–—to]+\s*(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s*)?(?:20\d{2}|present|current|ongoing))?$/i;

const COMPANY_ROLE_HINT =
  /\b(?:intern(?:ship)?|trainee|training|engineer(?:ing)?|developer|analyst|researcher|associate|fellow(?:ship)?|lead|architect|consultant|manager|coordinator|executive|apprentice|sde|software|data|product|summer|winter|vocational)\b/i;

const FORBIDDEN_COMPANY_WORDS =
  /\b(?:intern(?:ship)?|trainee|training|engineer|developer|analyst)\b/i;

const BULLET_VERB_LINE =
  /^[•·◦▪▸*-]\s*(?:built|developed|implemented|created|designed|worked|led|reduced|improved|optimized|integrated|migrated|wrote|automated|managed|collaborated|deployed|engineered|achieved|used|analyzed)\b/i;

function isKnownCompanyExact(value: string, knownCompanies: string[]): string | null {
  const lower = value.toLowerCase();
  for (const known of knownCompanies) {
    if (known.toLowerCase() === lower) {
      return known;
    }
  }
  return null;
}

function cleanOrganizationName(raw: string): string {
  let cleaned = stripLeadingDecorations(collapseWhitespace(raw));
  // Strip bracketed annotations like [Certificate], [Offer], etc.
  cleaned = cleaned.replace(/\s*\[[^\]]*\]/g, "");
  // Strip trailing parenthesized locations/dates like (Remote), (May 2025 - Jul 2025)
  cleaned = cleaned.replace(/\s*\([^)]*(?:20\d{2}|remote|hybrid|onsite|certificate|india|bengaluru|bangalore|mumbai|delhi|hyderabad|pune)[^)]*\)/gi, "");
  // Strip trailing date phrases
  cleaned = cleaned.replace(DATE_SPAN_OR_MONTH_TAIL, "");
  // Strip descriptors after dashes (e.g. "Tata Steel — Vocational Training")
  cleaned = cleaned.replace(/\s+[—–-]\s+.*$/, "");
  // Strip trailing commas/pipes/colons
  cleaned = cleaned.replace(/[,|;:\s-]+$/, "").trim();
  return cleaned;
}

function acceptCompanyCandidate(
  rawOrg: string,
  knownCompanies: string[]
): string | null {
  const cleaned = cleanOrganizationName(rawOrg);
  if (!cleaned || cleaned.length < 2 || cleaned.length > 60) {
    return null;
  }
  if (isSectionHeader(cleaned) || DATE_SPAN_ONLY.test(cleaned)) {
    return null;
  }
  if (/[.:!?]$/.test(cleaned) && /^[a-z]/.test(cleaned)) {
    return null;
  }

  const canonical = isKnownCompanyExact(cleaned, knownCompanies);
  if (canonical) {
    return canonical;
  }

  if (FORBIDDEN_COMPANY_WORDS.test(cleaned)) {
    return null;
  }

  if (/^(?:remote|hybrid|onsite|certificate|present|current|india)$/i.test(cleaned)) {
    return null;
  }

  return cleaned;
}

export function parseExperienceCompany(
  line: string,
  knownCompanies: string[] = []
): string | null {
  if (/^[•·◦▪▸*-]/.test(line) || BULLET_VERB_LINE.test(line)) {
    return null;
  }

  const cleaned = collapseWhitespace(line);
  if (!cleaned) return null;

  // Strip trailing [Certificate] and trailing pipe date/location segments first
  const withoutBrackets = cleaned.replace(/\s*\[[^\]]*\]/g, "").trim();

  // Pattern 1: "Title @ Org" or "Title at Org"
  const atMatch = withoutBrackets.match(
    /^.+?\s+(?:@|\bat\b)\s+(.+)$/i
  );
  if (atMatch?.[1]) {
    const firstSegment = atMatch[1].split(/\s*\|\s*/)[0] ?? atMatch[1];
    return acceptCompanyCandidate(firstSegment, knownCompanies);
  }

  // Split by pipe "|" and remove pure dates / locations
  const pipeParts = withoutBrackets
    .split(/\s*\|\s*/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && !DATE_SPAN_ONLY.test(part));

  // Pattern 2: "Title | Org" (or "Org | Title")
  if (pipeParts.length >= 2) {
    const first = pipeParts[0];
    const second = pipeParts[1];
    const firstHasRole = COMPANY_ROLE_HINT.test(first);
    const secondCandidate = acceptCompanyCandidate(second, knownCompanies);
    const firstCandidate = acceptCompanyCandidate(first, knownCompanies);

    if (firstHasRole && secondCandidate) {
      return secondCandidate;
    }
    if (!firstHasRole && firstCandidate && COMPANY_ROLE_HINT.test(second)) {
      return firstCandidate;
    }
    if (secondCandidate && !firstHasRole) {
      return secondCandidate;
    }
  }

  // Strip any trailing pipe date on single-header lines before checking "Org — Role" / "Title, Org"
  const primarySegment = pipeParts[0] ?? withoutBrackets;
  const withoutDates = primarySegment
    .replace(DATE_SPAN_OR_MONTH_TAIL, "")
    .trim();

  // Pattern 3: "Org — Role" (or "Role — Org")
  const dashMatch = withoutDates.match(/^(.+?)\s+[—–-]\s+(.+)$/);
  if (dashMatch?.[1] && dashMatch?.[2]) {
    const left = dashMatch[1].trim();
    const right = dashMatch[2].trim();
    const leftHasRole = COMPANY_ROLE_HINT.test(left);
    const rightHasRole = COMPANY_ROLE_HINT.test(right);

    if (rightHasRole && !leftHasRole) {
      return acceptCompanyCandidate(left, knownCompanies);
    }
    if (leftHasRole && !rightHasRole) {
      return acceptCompanyCandidate(right, knownCompanies);
    }
    return null;
  }

  // Pattern 4: "Title, Org"
  const commaIdx = withoutDates.indexOf(",");
  if (commaIdx > 0) {
    const left = withoutDates.slice(0, commaIdx).trim();
    const right = withoutDates.slice(commaIdx + 1).trim();
    if (COMPANY_ROLE_HINT.test(left)) {
      return acceptCompanyCandidate(right, knownCompanies);
    }
  }

  return null;
}

function detectSectionHeading(line: string): CvSection | null {
  if (line.length > 60) return null;
  for (const heading of SECTION_HEADINGS) {
    if (heading.pattern.test(line)) {
      return heading.section;
    }
  }
  return null;
}

function detectInlineSection(line: string): { section: Exclude<CvSection, "none">; rest: string } | null {
  for (const inline of INLINE_SECTION_PREFIXES) {
    const match = line.match(inline.pattern);
    if (match?.[1]) {
      return { section: inline.section, rest: match[1].trim() };
    }
  }
  return null;
}

const DEGREE_LINE_REGEX =
  /\b(?:B\.?\s*Tech|M\.?\s*Tech|B\.?\s*Sc\.?|M\.?\s*Sc\.?|B\.?\s*Com\.?|B\.?\s*Des\.?|M\.?\s*B\.?\s*A\.?|MBA|Ph\.?\s*D\.?|B\.\s*E\.?|M\.\s*E\.?|B\.\s*A\.?|M\.\s*S\.?|Bachelor(?:\s+of\s+[A-Za-z &]+)?|Master(?:'?s)?(?:\s+(?:of|in)\s+[A-Za-z &]+)?|Dual\s+Degree|Integrated\s+M\.?\s*Sc\.?)(?=$|[\s,)|;:-])(?:\s*\([^)]+\))?(?:\s+(?:in|of)\s+[A-Za-z &-]+|\s+[A-Z][A-Za-z &-]+)?/i;

const INSTITUTION_KEYWORD_REGEX =
  /\b(?:university|institute|college|school|academy|iit|nit|iiit|bits|iim|dtu|nsut|nsit)\b/i;

function cleanEducationNoise(raw: string): string {
  return stripLeadingDecorations(raw)
    .replace(/\|?\s*(?:cgpa|sgpa|gpa|grade|percentage|marks)\s*:?\s*[\d./%]+.*$/i, "")
    .replace(/\b(?:class\s+of\s+20\d{2}|expected\s+20\d{2})\b/gi, "")
    .replace(DATE_SPAN_OR_MONTH_TAIL, "")
    .replace(/[,|;—–-]+$/, "")
    .trim();
}

function parseEducationLine(
  content: string,
  sourceLine: string,
  vocabulary: DbVocabulary
): { education: ExtractedFact[]; coursework: ExtractedFact[] } {
  const courseworkMatch = content.match(
    /^(?:[-•·◦▪*]+\s*)?(?:relevant\s+)?coursework\s*:\s*(.+)$/i
  );
  if (courseworkMatch?.[1]) {
    const coursework: ExtractedFact[] = [];
    for (const part of splitOutsideParentheses(courseworkMatch[1])) {
      const course = stripLeadingDecorations(collapseWhitespace(part))
        .replace(/[.]+$/, "")
        .trim();
      if (
        course.length >= 3 &&
        course.length <= 60 &&
        !hasUnbalancedBrackets(course) &&
        !isSectionHeader(course) &&
        !SKILL_STOPWORDS.has(course.toLowerCase())
      ) {
        coursework.push({
          type: "coursework",
          value: course,
          source_snippet: sourceLine,
        });
      }
    }
    return { education: [], coursework };
  }

  const education: ExtractedFact[] = [];
  let remaining = cleanEducationNoise(content);

  // Skip score-only or bullet-achievement lines inside Education
  if (
    /^(?:cgpa|sgpa|gpa|percentage|class\s+x|class\s+xii|10th|12th|cbse|icse)\b/i.test(
      remaining
    ) ||
    BULLET_VERB_LINE.test(sourceLine)
  ) {
    return { education: [], coursework: [] };
  }

  for (const rule of CANONICAL_INSTITUTIONS) {
    rule.pattern.lastIndex = 0;
    if (rule.pattern.test(remaining)) {
      education.push({
        type: "education",
        value: rule.canonical,
        source_snippet: sourceLine,
      });
      rule.pattern.lastIndex = 0;
      remaining = remaining.replace(rule.pattern, " ").trim();
    }
  }

  for (const inst of vocabulary.institutions) {
    const instRegex = new RegExp(
      `(?<![A-Za-z0-9])${escapeRegExp(inst)}(?![A-Za-z0-9])`,
      "i"
    );
    if (instRegex.test(remaining)) {
      education.push({
        type: "education",
        value: inst,
        source_snippet: sourceLine,
      });
      remaining = remaining.replace(instRegex, " ").trim();
    }
  }

  remaining = cleanEducationNoise(remaining);

  const degreeMatch = remaining.match(DEGREE_LINE_REGEX);
  if (degreeMatch?.[0]) {
    const degreeValue = cleanEducationNoise(degreeMatch[0]);
    if (degreeValue.length >= 3) {
      education.push({
        type: "education",
        value: degreeValue,
        source_snippet: sourceLine,
      });
    }
    remaining = cleanEducationNoise(remaining.replace(degreeMatch[0], " "));
  }

  if (
    education.length === 0 &&
    remaining.length >= 3 &&
    remaining.length <= 100 &&
    INSTITUTION_KEYWORD_REGEX.test(remaining)
  ) {
    education.push({
      type: "education",
      value: remaining,
      source_snippet: sourceLine,
    });
  }

  return { education, coursework: [] };
}

const PROJECT_BRACKET_MARKER =
  /\[(?:github|gitlab|live|demo|code|link|app|web|apk|play\s*store|pypi|npm|video|docs|paper|website)[^\]]*\]/i;

const PROJECT_MONTH_YEAR =
  /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+20\d{2}\b/i;

const LABEL_COLON_LINE =
  /^(?:[•·◦▪▸*-]\s*)?[A-Za-z][A-Za-z0-9 &/+()-]{1,32}:\s+/;

const PROJECT_ROLE_EXCLUSION =
  /\b(?:intern(?:ship)?|trainee|training|vocational|fellow(?:ship)?|engineer|developer|analyst|consultant|manager|associate|officer)\b/i;

function balanceParentheses(input: string): string {
  let depth = 0;
  let result = "";
  const openIndices: number[] = [];

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === "(") {
      openIndices.push(result.length);
      depth++;
      result += ch;
    } else if (ch === ")") {
      if (depth > 0) {
        depth--;
        openIndices.pop();
        result += ch;
      }
    } else {
      result += ch;
    }
  }

  if (openIndices.length > 0) {
    result = result.slice(0, openIndices[0]);
  }

  return collapseWhitespace(result).replace(/[,|;:\s—–-]+$/, "").trim();
}

function stripCommaTailOutsideParens(input: string): string {
  let depth = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === "(") depth++;
    else if (ch === ")" && depth > 0) depth--;
    else if (ch === "," && depth === 0) {
      return input.slice(0, i).trim();
    }
  }
  return input;
}

export function cleanProjectTitle(raw: string): string {
  let cleaned = stripLeadingDecorations(collapseWhitespace(raw));
  cleaned = cleaned.replace(/\s*\[[^\]]*\]/g, "");
  cleaned = cleaned.replace(
    /\s*\((?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+)?20\d{2}(?:\s*[-–—to]+\s*(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s*)?(?:20\d{2}|present|current|ongoing))?\)/gi,
    ""
  );
  cleaned = cleaned.replace(DATE_SPAN_OR_MONTH_TAIL, "");
  cleaned = cleaned.replace(/\s*[|—–-]\s*$/, "").trim();
  const balanced = balanceParentheses(cleaned);
  if (/\s+[—–-]\s+/.test(balanced)) {
    return stripCommaTailOutsideParens(balanced);
  }
  return balanced;
}

export function extractProjectTitle(
  content: string,
  rawLine: string,
  section: CvSection,
  knownCompanies: string[]
): string | null {
  if (/^[•·◦▪▸*-]\s*/.test(rawLine)) {
    return null;
  }

  const trimmed = stripLeadingDecorations(collapseWhitespace(content));
  if (!trimmed || LABEL_COLON_LINE.test(trimmed)) {
    return null;
  }

  if (/@|\+?\d{8,}/.test(trimmed) || isSectionHeader(trimmed)) {
    return null;
  }

  if (/[.!?]$/.test(trimmed)) {
    return null;
  }

  const hasTechParens = extractSkillsFromParentheses(trimmed).length > 0;
  const hasBracketMarker = PROJECT_BRACKET_MARKER.test(trimmed);
  const hasMonthYear = PROJECT_MONTH_YEAR.test(trimmed);
  const hasDashSubtitle = /^.+\s+[—–-]\s+.+$/.test(trimmed);

  if (section === "experience") {
    if (
      parseExperienceCompany(trimmed, knownCompanies) !== null ||
      PROJECT_ROLE_EXCLUSION.test(trimmed)
    ) {
      return null;
    }
    if (!hasTechParens && !hasBracketMarker && !hasDashSubtitle) {
      return null;
    }
  } else if (section === "projects") {
    if (!hasTechParens && !hasBracketMarker && !hasMonthYear && !hasDashSubtitle) {
      return null;
    }
  } else {
    return null;
  }

  const title = cleanProjectTitle(trimmed);
  if (
    !title ||
    title.length < 3 ||
    title.length > 100 ||
    isFragmentValue("project", title)
  ) {
    return null;
  }

  return title;
}

export function extractFactsHeuristic(
  text: string,
  vocabulary: DbVocabulary
): ExtractedFact[] {
  if (!text.trim()) return [];

  const preprocessed = preprocessCvText(text);
  if (!preprocessed) return [];

  const collected: ExtractedFact[] = [];
  const deferredCoursework: ExtractedFact[] = [];
  const rawLines = preprocessed.split("\n");
  let currentSection: CvSection = "none";
  let inRelevantCoursework = false;

  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line || /^[-_=*]{3,}$/.test(line)) continue;

    const headingSection = detectSectionHeading(line);
    if (headingSection) {
      currentSection = headingSection;
      inRelevantCoursework = false;
      continue;
    }

    if (
      currentSection === "education" &&
      /^(?:[-•·◦▪*]+\s*)?relevant\s+coursework\s*:?$/i.test(line)
    ) {
      inRelevantCoursework = true;
      continue;
    }

    const inline = detectInlineSection(line);
    const activeSection = inline ? inline.section : currentSection;
    const content = inline ? inline.rest : line;

    if (
      activeSection === "achievements" ||
      activeSection === "profile" ||
      activeSection === "certifications"
    ) {
      continue;
    }

    // 1. Education & Relevant Coursework strictly from Education section
    if (activeSection === "education") {
      if (inRelevantCoursework) {
        const { coursework } = parseEducationLine(
          `Relevant Coursework: ${content}`,
          line,
          vocabulary
        );
        deferredCoursework.push(...coursework);
        continue;
      }
      const { education, coursework } = parseEducationLine(
        content,
        line,
        vocabulary
      );
      collected.push(...education);
      deferredCoursework.push(...coursework);
      if (coursework.length > 0 && education.length === 0) {
        continue;
      }
    }

    // 2. Company extraction strictly from Experience section entry headers
    if (activeSection === "experience") {
      const inferredCompany = parseExperienceCompany(
        content,
        vocabulary.companies
      );
      if (inferredCompany) {
        collected.push({
          type: "company",
          value: inferredCompany,
          source_snippet: line,
        });
      }
    }

    // 3. Skills extraction (Skills section lists, project parentheses, and TECH_TERMS allowlist)
    if (activeSection === "skills") {
      const parsedSkills = splitSkillListLine(content);
      for (const token of parsedSkills.tokens) {
        collected.push({
          type: parsedSkills.kind,
          value: token,
          source_snippet: line,
        });
      }
    } else {
      for (const skill of extractSkillsFromParentheses(content)) {
        collected.push({
          type: "skill",
          value: skill,
          source_snippet: line,
        });
      }
      const matchedOnLine: string[] = [];
      for (const tech of MULTI_CHAR_TECH_TERMS) {
        const canonicalTech = canonicalizeSkill(tech);
        const covered = matchedOnLine.some(
          (prev) =>
            prev.toLowerCase() === canonicalTech.toLowerCase() ||
            prev.toLowerCase().includes(tech.toLowerCase())
        );
        if (!covered && matchTechTerm(content, tech)) {
          matchedOnLine.push(tech);
          collected.push({
            type: "skill",
            value: canonicalTech,
            source_snippet: line,
          });
        }
      }
    }

    // 5. Projects extraction (from Projects section AND sub-project title lines in Experience)
    if (activeSection === "projects" || activeSection === "experience") {
      const projectTitle = extractProjectTitle(
        content,
        line,
        activeSection,
        vocabulary.companies
      );
      if (projectTitle) {
        collected.push({
          type: "project",
          value: projectTitle,
          source_snippet: line,
        });
      }
    }

    // 6. Interests extraction
    if (activeSection === "interests") {
      for (const token of splitInterestTokens(content)) {
        collected.push({
          type: "interest",
          value: token,
          source_snippet: line,
        });
      }
    }
  }

  collected.push(...deferredCoursework);
  return filterVerifiedFacts(collected, text, preprocessed, vocabulary.companies);
}

export async function extractFactsWithMeta(
  text: string,
  options: ExtractFactsOptions = {}
): Promise<ExtractFactsWithMetaResult> {
  const startMs = performance.now();
  if (!text || !text.trim()) {
    return { facts: [], method: "empty", durationMs: 0 };
  }

  const preprocessed = preprocessCvText(text);
  const vocabulary = options.vocabulary ?? loadDbVocabulary();

  const heuristicPromise = Promise.resolve().then(() =>
    extractFactsHeuristic(text, vocabulary)
  );

  const skipLlm = Boolean(options.disableLlm) || isLocalModelDisabled();
  if (!skipLlm) {
    const [llmFacts, heuristicFacts] = await Promise.all([
      extractFactsWithOllama(text, preprocessed, vocabulary.companies, {
        ollamaUrl: options.ollamaUrl ?? OLLAMA_URL,
        model: options.model ?? OLLAMA_MODEL,
        timeoutMs: options.timeoutMs ?? OLLAMA_EXTRACT_TIMEOUT_MS,
      }),
      heuristicPromise,
    ]);

    if (llmFacts && llmFacts.length > 0) {
      const hasEducation = llmFacts.some((f) => f.type === "education");
      const merged = hasEducation
        ? llmFacts
        : deduplicateFacts([
            ...heuristicFacts.filter(
              (f) => f.type === "education" || f.type === "coursework"
            ),
            ...llmFacts,
          ]);
      const durationMs = Math.round(performance.now() - startMs);
      return { facts: merged, method: "ollama", durationMs };
    }

    const durationMs = Math.round(performance.now() - startMs);
    return { facts: heuristicFacts, method: "heuristic", durationMs };
  }

  const heuristicFacts = await heuristicPromise;
  const durationMs = Math.round(performance.now() - startMs);
  return { facts: heuristicFacts, method: "heuristic", durationMs };
}

export async function extractFacts(
  text: string,
  options: ExtractFactsOptions = {}
): Promise<ExtractedFact[]> {
  const result = await extractFactsWithMeta(text, options);
  return result.facts;
}
