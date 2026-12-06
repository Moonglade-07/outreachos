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

export const SHOW_EMAILS =
  process.env.SHOW_EMAILS?.trim().toLowerCase() === "true";

export const SQLITE_DB_PATH =
  process.env.SQLITE_DB_PATH?.trim() || "outreachos.db";
