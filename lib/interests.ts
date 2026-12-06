export const FIXED_INTEREST_OPTIONS = [
  "voice AI",
  "AI agents",
  "developer tools",
  "fintech",
  "healthtech",
  "climate",
  "consumer apps",
  "infrastructure",
  "data engineering",
  "mobile apps",
] as const;

const SECTOR_PART_ALIASES: Record<string, string> = {
  devtools: "developer tools",
  "dev tools": "developer tools",
  voice: "voice AI",
  infra: "infrastructure",
  "mobile apps": "mobile apps",
  fintech: "fintech",
  healthtech: "healthtech",
  "consumer apps": "consumer apps",
  "data engineering": "data engineering",
  climate: "climate",
};

const INTEREST_SKILL_SIGNALS: Record<string, string[]> = {
  "AI agents": [
    "langchain",
    "llamaindex",
    "ollama",
    "openai api",
    "anthropic api",
    "rag",
    "llms",
    "faiss",
    "chromadb",
    "pinecone",
    "qdrant",
    "ai agents",
  ],
  "voice AI": [
    "whisper",
    "webrtc",
    "websockets",
    "socket.io",
    "nlp",
    "pytorch",
    "tensorflow",
    "fastapi",
    "python",
  ],
  AI: [
    "pytorch",
    "tensorflow",
    "keras",
    "scikit-learn",
    "hugging face",
    "transformers",
    "langchain",
    "llamaindex",
    "ollama",
    "llms",
    "rag",
    "nlp",
    "computer vision",
    "opencv",
    "cuda",
    "mlflow",
  ],
  "data engineering": [
    "pandas",
    "pyspark",
    "apache spark",
    "apache kafka",
    "kafka",
    "apache airflow",
    "airflow",
    "bigquery",
    "google bigquery",
    "snowflake",
    "redshift",
    "dbt",
    "duckdb",
    "clickhouse",
    "hive",
    "hadoop",
    "etl",
    "sql",
    "postgresql",
    "google sheets",
    "gcp",
  ],
  "mobile apps": [
    "kotlin",
    "jetpack compose",
    "android",
    "android sdk",
    "retrofit",
    "room",
    "hilt",
    "dagger",
    "coroutines",
    "kotlin multiplatform",
    "flutter",
    "dart",
    "swift",
    "swiftui",
    "uikit",
    "react native",
    "expo",
    "firebase",
  ],
  "developer tools": [
    "typescript",
    "javascript",
    "next.js",
    "node.js",
    "express.js",
    "fastapi",
    "rust",
    "go",
    "graphql",
    "rest apis",
    "rest api",
    "git",
    "github",
    "github actions",
    "ci/cd",
    "docker",
    "vite",
    "webpack",
    "postman",
    "swagger",
  ],
  infrastructure: [
    "docker",
    "kubernetes",
    "terraform",
    "ansible",
    "jenkins",
    "aws",
    "gcp",
    "google cloud",
    "azure",
    "linux",
    "nginx",
    "cloudflare",
    "cloudflare workers",
    "prometheus",
    "grafana",
    "datadog",
    "redis",
    "kafka",
    "go",
    "rust",
  ],
  "consumer apps": [
    "react",
    "next.js",
    "tailwind css",
    "react native",
    "flutter",
    "android",
    "ios",
    "firebase",
    "supabase",
    "figma",
  ],
  SaaS: [
    "react",
    "next.js",
    "typescript",
    "node.js",
    "express.js",
    "postgresql",
    "prisma",
    "drizzle orm",
    "supabase",
    "tailwind css",
  ],
};

function normalizeSectorOption(part: string): string {
  const cleaned = part.replace(/\s+/g, " ").trim();
  const alias = SECTOR_PART_ALIASES[cleaned.toLowerCase()];
  return alias ?? cleaned;
}

export function collectInterestOptions(startupSectors: string[]): string[] {
  const seen = new Set<string>();
  const options: string[] = [];

  function pushUnique(raw: string) {
    const cleaned = normalizeSectorOption(raw);
    if (!cleaned) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    options.push(cleaned);
  }

  for (const option of FIXED_INTEREST_OPTIONS) {
    pushUnique(option);
  }

  for (const sector of startupSectors) {
    if (!sector) continue;
    for (const part of sector.split("/")) {
      pushUnique(part);
    }
  }

  return options;
}

export function buildInterestSuggestions(
  startupSectors: string[],
  extractedSkills: string[]
): string[] {
  const allOptions = collectInterestOptions(startupSectors);
  const skillSet = new Set(
    extractedSkills.map((skill) => skill.trim().toLowerCase()).filter(Boolean)
  );

  if (skillSet.size === 0) {
    return allOptions;
  }

  return allOptions
    .map((option, index) => {
      const signals = INTEREST_SKILL_SIGNALS[option] ?? [];
      let score = 0;
      for (const signal of signals) {
        if (skillSet.has(signal)) {
          score++;
        }
      }
      return { option, score, index };
    })
    .sort((a, b) => {
      if (a.score !== b.score) {
        return b.score - a.score;
      }
      return a.index - b.index;
    })
    .map((entry) => entry.option);
}
