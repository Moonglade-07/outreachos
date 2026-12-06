import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { eq, isNull } from "drizzle-orm";
import { db, sqlite } from "../db/index.ts";
import { runMigrations } from "../db/migrate.ts";
import { founders, startups, type EmailBreakdown } from "../db/schema.ts";
import { VERIFIER_URL } from "../lib/config.ts";
import { normaliseDomain, parseCsv } from "../lib/csv.ts";
import { fetchWithTimeout } from "../lib/http.ts";

const VERIFIER_FIND_TIMEOUT_MS = 10_000;
const VERIFIER_HEALTH_TIMEOUT_MS = 3_000;
const MAX_CONCURRENT_REQUESTS = 2;

const NAME_PREFIXES = new Set(["dr", "mr", "ms", "mrs", "prof"]);
const NAME_SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv", "phd", "md"]);

export type EnrichmentMode = "smtp_on" | "pattern_only";

export type EnrichedEmailStatus =
  | "verified"
  | "catch_all"
  | "pattern_guess"
  | "rejected"
  | "invalid_domain";

export interface VerifierCandidate {
  email: string;
  pattern: string;
  score: number;
  pattern_prior: number;
  mx: string;
  smtp: string;
  catch_all: boolean;
  notes: string[];
}

export interface VerifierFindResponse {
  first: string;
  last: string;
  domain: string;
  mx: string;
  mx_hosts: string[];
  catch_all: boolean;
  port_25_blocked: boolean;
  candidates: VerifierCandidate[];
}

export interface EnrichReportRow {
  founder: string;
  startup: string;
  email: string;
  status: EnrichedEmailStatus;
  confidence: number;
  mx: string;
  smtp: string;
  catchAll: boolean;
  mode: EnrichmentMode;
  runAt: string;
}

function stripTokenAffixPunctuation(token: string): string {
  return token.replace(/^[.,]+|[.,]+$/g, "").toLowerCase();
}

/**
 * Splits a full founder name into first and last parts, handling single-word
 * names, leading titles, and trailing generational/degree suffixes.
 */
export function splitFounderName(rawName: string): {
  first: string;
  last: string;
} {
  const tokens = rawName
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/,+$/g, ""))
    .filter(Boolean);

  while (
    tokens.length > 1 &&
    NAME_PREFIXES.has(stripTokenAffixPunctuation(tokens[0]))
  ) {
    tokens.shift();
  }

  while (
    tokens.length > 1 &&
    NAME_SUFFIXES.has(stripTokenAffixPunctuation(tokens[tokens.length - 1]))
  ) {
    tokens.pop();
  }

  if (tokens.length === 0) {
    return { first: "", last: "" };
  }
  if (tokens.length === 1) {
    return { first: tokens[0], last: "" };
  }
  return {
    first: tokens[0],
    last: tokens.slice(1).join(" "),
  };
}

export function resolveEnrichmentMode(
  envValue = process.env.VERIFIER_SMTP
): EnrichmentMode {
  return envValue?.trim().toLowerCase() === "on" ? "smtp_on" : "pattern_only";
}

export function mapVerifierOutcome(
  response: VerifierFindResponse,
  mode: EnrichmentMode
): {
  email: string | null;
  status: EnrichedEmailStatus;
  confidence: number;
  mx: string;
  smtp: string;
  catchAll: boolean;
  breakdown: EmailBreakdown;
} {
  const top = response.candidates[0];
  if (response.mx === "invalid_domain" || !top) {
    return {
      email: null,
      status: "invalid_domain",
      confidence: top?.score ?? 0,
      mx: response.mx,
      smtp: top?.smtp ?? "unreachable",
      catchAll: false,
      breakdown: {
        score: top?.score ?? 0,
        pattern_prior: top?.pattern_prior ?? 0,
        mx: response.mx,
        smtp: top?.smtp ?? "unreachable",
        catch_all: false,
        notes: top?.notes ?? ["Domain has no valid MX or A record"],
        pattern: top?.pattern,
        mode,
      },
    };
  }

  const isCatchAll = response.catch_all || top.catch_all;
  let status: EnrichedEmailStatus;
  let email: string | null = top.email;

  if (isCatchAll) {
    status = "catch_all";
  } else if (top.smtp === "accepted") {
    status = "verified";
  } else if (top.smtp === "rejected") {
    status = "rejected";
    email = null;
  } else {
    status = "pattern_guess";
  }

  return {
    email,
    status,
    confidence: top.score,
    mx: top.mx,
    smtp: top.smtp,
    catchAll: isCatchAll,
    breakdown: {
      score: top.score,
      pattern_prior: top.pattern_prior,
      mx: top.mx,
      smtp: top.smtp,
      catch_all: isCatchAll,
      notes: top.notes,
      pattern: top.pattern,
      mode,
    },
  };
}

export function maskEmail(email: string): string {
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf("@");
  if (atIndex <= 0) {
    return trimmed;
  }
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  return `${local[0]}***@${domain}`;
}

function csvEscape(value: string): string {
  if (value.includes(",") || value.includes('"') || value.includes("\n")) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function loadFakeSampleDomains(): Set<string> {
  const fakePath = path.resolve(process.cwd(), "data/sample-fake.csv");
  if (!fs.existsSync(fakePath)) {
    return new Set();
  }
  const parsed = parseCsv(fs.readFileSync(fakePath, "utf8"));
  const domains = new Set<string>();
  for (const row of parsed.rows) {
    const d = normaliseDomain(row.values.domain);
    if (d) {
      domains.add(d);
    }
  }
  return domains;
}

async function isVerifierOnline(baseUrl: string): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/health`,
      { method: "GET" },
      VERIFIER_HEALTH_TIMEOUT_MS
    );
    return res.ok;
  } catch {
    return false;
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const idx = nextIndex;
      nextIndex += 1;
      results[idx] = await worker(items[idx]);
    }
  }

  const workerCount = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

export async function runEnrichment(options?: {
  force?: boolean;
  verifierUrl?: string;
  mode?: EnrichmentMode;
  reportPath?: string;
}): Promise<{ offline: boolean; rows: EnrichReportRow[] }> {
  runMigrations();

  const force = options?.force ?? process.argv.includes("--force");
  const verifierUrl = (options?.verifierUrl ?? VERIFIER_URL).replace(
    /\/+$/,
    ""
  );
  const mode = options?.mode ?? resolveEnrichmentMode();
  const smtpEnabled = mode === "smtp_on";
  const reportPath =
    options?.reportPath ??
    path.resolve(process.cwd(), "data/email-report.csv");

  const online = await isVerifierOnline(verifierUrl);
  if (!online) {
    console.log(
      `Verifier is offline at ${verifierUrl}. Start it with "verifier serve" and re-run. No existing data was modified.`
    );
    return { offline: true, rows: [] };
  }

  const fakeDomains = loadFakeSampleDomains();

  const query = db
    .select({
      id: founders.id,
      name: founders.name,
      startupName: startups.name,
      startupDomain: startups.domain,
    })
    .from(founders)
    .innerJoin(startups, eq(founders.startupId, startups.id));

  const founderRows = (
    force ? query.all() : query.where(isNull(founders.email)).all()
  ).filter((row) => {
    const domain = normaliseDomain(row.startupDomain);
    return (
      domain.length > 0 &&
      !fakeDomains.has(domain) &&
      !domain.endsWith(".example") &&
      !domain.endsWith(".invalid")
    );
  });

  if (founderRows.length === 0) {
    console.log(
      force
        ? "No eligible founders found in SQLite."
        : "All founders already have emails (pass --force to re-enrich)."
    );
    return { offline: false, rows: [] };
  }

  const runAt = new Date().toISOString();

  const enriched = await mapWithConcurrency(
    founderRows,
    MAX_CONCURRENT_REQUESTS,
    async (row) => {
      const { first, last } = splitFounderName(row.name);
      const response = await fetchWithTimeout(
        `${verifierUrl}/find`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            first,
            last,
            domain: row.startupDomain,
            smtp: smtpEnabled,
          }),
        },
        VERIFIER_FIND_TIMEOUT_MS
      );

      if (!response.ok) {
        const body = await response.text();
        throw new Error(
          `Verifier /find returned ${response.status} for ${row.name} (${row.startupDomain}): ${body}`
        );
      }

      const payload = (await response.json()) as VerifierFindResponse;
      const mapped = mapVerifierOutcome(payload, mode);
      return { row, mapped };
    }
  );

  db.transaction((tx) => {
    for (const { row, mapped } of enriched) {
      tx.update(founders)
        .set({
          email: mapped.email,
          emailStatus: mapped.status,
          emailConfidence: mapped.confidence,
          emailBreakdown: mapped.breakdown,
        })
        .where(eq(founders.id, row.id))
        .run();
    }
  });

  const reportRows: EnrichReportRow[] = enriched.map(({ row, mapped }) => ({
    founder: row.name,
    startup: row.startupName,
    email: mapped.email ?? "",
    status: mapped.status,
    confidence: mapped.confidence,
    mx: mapped.mx,
    smtp: mapped.smtp,
    catchAll: mapped.catchAll,
    mode,
    runAt,
  }));

  const csvLines = [
    "founder,startup,email,status,confidence,mx,smtp,catch_all,mode,run_at",
    ...reportRows.map((r) =>
      [
        csvEscape(r.founder),
        csvEscape(r.startup),
        csvEscape(r.email),
        csvEscape(r.status),
        String(r.confidence),
        csvEscape(r.mx),
        csvEscape(r.smtp),
        String(r.catchAll),
        csvEscape(r.mode),
        csvEscape(r.runAt),
      ].join(",")
    ),
  ];

  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, `${csvLines.join("\n")}\n`, "utf8");

  const statusCounts: Record<string, number> = {};
  let totalConfidence = 0;
  for (const r of reportRows) {
    statusCounts[r.status] = (statusCounts[r.status] ?? 0) + 1;
    totalConfidence += r.confidence;
  }
  const avgConfidence = Number((totalConfidence / reportRows.length).toFixed(1));

  console.log(
    `Enriched ${reportRows.length} founder(s) [mode=${mode}] -> ${path.relative(process.cwd(), reportPath)}`
  );
  console.log("Summary by status:");
  for (const [status, count] of Object.entries(statusCounts)) {
    console.log(`  - ${status}: ${count}`);
  }
  console.log(`Average confidence: ${avgConfidence}`);

  return { offline: false, rows: reportRows };
}

const isMain =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  runEnrichment()
    .catch((err) => {
      console.error("Email enrichment failed:", err);
      process.exitCode = 1;
    })
    .finally(() => {
      sqlite.close();
    });
}
