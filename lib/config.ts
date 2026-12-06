export const DEFAULT_FETCH_TIMEOUT_MS = 8000;

export const TIMEOUTS = {
  defaultMs: DEFAULT_FETCH_TIMEOUT_MS,
  ollamaMs: 30000,
  verifierMs: 8000,
  smtpMs: 10000,
} as const;

export const PAGINATION = {
  defaultLimit: 20,
  maxLimit: 100,
} as const;

export type SimilarityMode = "semantic" | "lexical";

function isTruthyFlag(raw: string | undefined): boolean {
  const normalized = raw?.trim().toLowerCase();
  return normalized === "true" || normalized === "1";
}

export function getSimilarityMode(
  envValue: string | undefined = process.env.SIMILARITY_MODE
): SimilarityMode {
  return envValue?.trim().toLowerCase() === "lexical" ? "lexical" : "semantic";
}

export function isLocalModelDisabled(
  envValue: string | undefined = process.env.DISABLE_LOCAL_MODEL
): boolean {
  return isTruthyFlag(envValue);
}

export function isHostedDemo(
  envValue: string | undefined = process.env.HOSTED_DEMO
): boolean {
  return isTruthyFlag(envValue);
}

/**
 * In hosted demo mode, masked emails stay enforced regardless of SHOW_EMAILS.
 */
export function isShowEmailsEnabled(
  showEmailsEnv: string | undefined = process.env.SHOW_EMAILS,
  hostedDemoEnv: string | undefined = process.env.HOSTED_DEMO
): boolean {
  if (isHostedDemo(hostedDemoEnv)) {
    return false;
  }
  return isTruthyFlag(showEmailsEnv);
}

export function getSqliteDbPath(
  envValue: string | undefined = process.env.SQLITE_DB_PATH
): string {
  return envValue?.trim() || "outreachos.db";
}

export const OLLAMA_URL =
  process.env.OLLAMA_URL?.trim() || "http://127.0.0.1:11434";

export const OLLAMA_MODEL =
  process.env.OLLAMA_MODEL?.trim() || "qwen2.5:3b";

const parsedExtractTimeout = Number(process.env.OLLAMA_EXTRACT_TIMEOUT_MS);
export const OLLAMA_EXTRACT_TIMEOUT_MS =
  Number.isFinite(parsedExtractTimeout) && parsedExtractTimeout > 0
    ? parsedExtractTimeout
    : 25_000;

export const VERIFIER_URL =
  process.env.VERIFIER_URL?.trim() || "http://127.0.0.1:8080";

export const TEST_RECIPIENT =
  process.env.TEST_RECIPIENT?.trim() || "";

export const SIMILARITY_MODE: SimilarityMode = getSimilarityMode();
export const DISABLE_LOCAL_MODEL: boolean = isLocalModelDisabled();
export const HOSTED_DEMO: boolean = isHostedDemo();
export const SHOW_EMAILS: boolean = isShowEmailsEnabled();
export const SQLITE_DB_PATH: string = getSqliteDbPath();
