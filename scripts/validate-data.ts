import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { normaliseDomain, parseCsv, splitPipeList } from "../lib/csv.ts";

export interface ProblemRow {
  file: "startups.csv" | "founders.csv";
  lineNumber: number;
  severity: "error" | "warning";
  message: string;
}

export interface ValidStartupRow {
  lineNumber: number;
  name: string;
  website: string;
  domain: string;
  sector: string;
  stage: string;
  city: string;
  teamSize: string;
  whyGood: string;
  sourceUrl: string;
}

export interface ValidFounderRow {
  lineNumber: number;
  startupDomain: string;
  name: string;
  role: string;
  linkedinUrl: string;
  bio: string;
  education: string;
  pastCompanies: string[];
  skills: string[];
  interests: string[];
  sourceUrl: string;
}

export interface ValidationReport {
  rawStartups: number;
  uniqueStartups: number;
  duplicateStartups: number;
  rawFounders: number;
  validFounders: number;
  sectorCounts: Record<string, number>;
  cityCounts: Record<string, number>;
  stageCounts: Record<string, number>;
  founderCoverage: {
    educationPct: number;
    pastCompaniesPct: number;
    skillsPct: number;
    bioPct: number;
  };
  problems: ProblemRow[];
  errorCount: number;
  warningCount: number;
  startups: ValidStartupRow[];
  founders: ValidFounderRow[];
}

const STARTUP_HEADERS = [
  "name",
  "website",
  "domain",
  "sector",
  "stage",
  "city",
  "team_size",
  "why_good",
  "source_url",
] as const;

const FOUNDER_HEADERS = [
  "startup_domain",
  "name",
  "role",
  "linkedin_url",
  "bio",
  "education",
  "past_companies",
  "skills",
  "interests",
  "source_url",
] as const;

const REQUIRED_STARTUP_FIELDS = [
  "name",
  "domain",
  "source_url",
  "why_good",
] as const;

function incrementCount(map: Record<string, number>, rawKey: string): void {
  const key = rawKey.trim() || "(unspecified)";
  map[key] = (map[key] ?? 0) + 1;
}

function pct(numerator: number, denominator: number): number {
  if (denominator === 0) {
    return 0;
  }
  return Number(((numerator / denominator) * 100).toFixed(1));
}

function checkMissingHeaders(
  actual: string[],
  expected: readonly string[],
  file: ProblemRow["file"],
  problems: ProblemRow[]
): void {
  const headerSet = new Set(actual);
  const missing = expected.filter((col) => !headerSet.has(col));
  if (missing.length > 0) {
    problems.push({
      file,
      lineNumber: 1,
      severity: "error",
      message: `Missing required header columns: ${missing.join(", ")}`,
    });
  }
}

export function validateDataFiles(
  startupsPath = path.resolve(process.cwd(), "data/startups.csv"),
  foundersPath = path.resolve(process.cwd(), "data/founders.csv")
): ValidationReport {
  const problems: ProblemRow[] = [];

  const startupsContent = fs.readFileSync(startupsPath, "utf8");
  const foundersContent = fs.readFileSync(foundersPath, "utf8");

  const parsedStartups = parseCsv(startupsContent);
  const parsedFounders = parseCsv(foundersContent);

  checkMissingHeaders(
    parsedStartups.headers,
    STARTUP_HEADERS,
    "startups.csv",
    problems
  );
  checkMissingHeaders(
    parsedFounders.headers,
    FOUNDER_HEADERS,
    "founders.csv",
    problems
  );

  for (const err of parsedStartups.errors) {
    problems.push({
      file: "startups.csv",
      lineNumber: err.lineNumber,
      severity: "error",
      message: err.message,
    });
  }
  for (const err of parsedFounders.errors) {
    problems.push({
      file: "founders.csv",
      lineNumber: err.lineNumber,
      severity: "error",
      message: err.message,
    });
  }

  const startupsByDomain = new Map<string, ValidStartupRow>();
  let duplicateStartups = 0;

  for (const row of parsedStartups.rows) {
    const missingFields = REQUIRED_STARTUP_FIELDS.filter(
      (field) => !(row.values[field] ?? "").trim()
    );

    if (missingFields.length > 0) {
      problems.push({
        file: "startups.csv",
        lineNumber: row.lineNumber,
        severity: "error",
        message: `Missing required field(s): ${missingFields.join(", ")}`,
      });
      continue;
    }

    const domain = normaliseDomain(row.values.domain);
    if (!domain || !domain.includes(".") || /\s/.test(domain)) {
      problems.push({
        file: "startups.csv",
        lineNumber: row.lineNumber,
        severity: "error",
        message: `Invalid domain "${row.values.domain}"`,
      });
      continue;
    }

    const existing = startupsByDomain.get(domain);
    if (existing) {
      duplicateStartups += 1;
      problems.push({
        file: "startups.csv",
        lineNumber: row.lineNumber,
        severity: "warning",
        message: `Duplicate domain "${domain}" (already defined on line ${existing.lineNumber}); deduped`,
      });
      continue;
    }

    startupsByDomain.set(domain, {
      lineNumber: row.lineNumber,
      name: row.values.name,
      website: row.values.website ?? "",
      domain,
      sector: row.values.sector ?? "",
      stage: row.values.stage ?? "",
      city: row.values.city ?? "",
      teamSize: row.values.team_size ?? "",
      whyGood: row.values.why_good,
      sourceUrl: row.values.source_url,
    });
  }

  const validFounders: ValidFounderRow[] = [];

  for (const row of parsedFounders.rows) {
    const founderName = (row.values.name ?? "").trim();
    const rawDomain = (row.values.startup_domain ?? "").trim();
    const startupDomain = normaliseDomain(rawDomain);

    if (!founderName || !rawDomain) {
      const missing: string[] = [];
      if (!rawDomain) missing.push("startup_domain");
      if (!founderName) missing.push("name");
      problems.push({
        file: "founders.csv",
        lineNumber: row.lineNumber,
        severity: "error",
        message: `Missing required field(s): ${missing.join(", ")}`,
      });
      continue;
    }

    if (!startupsByDomain.has(startupDomain)) {
      problems.push({
        file: "founders.csv",
        lineNumber: row.lineNumber,
        severity: "error",
        message: `Unknown startup_domain "${rawDomain}" (normalised: "${startupDomain}") not found in startups.csv`,
      });
      continue;
    }

    validFounders.push({
      lineNumber: row.lineNumber,
      startupDomain,
      name: founderName,
      role: row.values.role ?? "",
      linkedinUrl: row.values.linkedin_url ?? "",
      bio: row.values.bio ?? "",
      education: row.values.education ?? "",
      pastCompanies: splitPipeList(row.values.past_companies),
      skills: splitPipeList(row.values.skills),
      interests: splitPipeList(row.values.interests),
      sourceUrl: row.values.source_url ?? "",
    });
  }

  const startups = Array.from(startupsByDomain.values());
  const sectorCounts: Record<string, number> = {};
  const cityCounts: Record<string, number> = {};
  const stageCounts: Record<string, number> = {};

  for (const startup of startups) {
    incrementCount(sectorCounts, startup.sector);
    incrementCount(cityCounts, startup.city);
    incrementCount(stageCounts, startup.stage);
  }

  const totalFounders = validFounders.length;
  const withEducation = validFounders.filter((f) => f.education.length > 0).length;
  const withPastCompanies = validFounders.filter(
    (f) => f.pastCompanies.length > 0
  ).length;
  const withSkills = validFounders.filter((f) => f.skills.length > 0).length;
  const withBio = validFounders.filter((f) => f.bio.length > 0).length;

  const errorCount = problems.filter((p) => p.severity === "error").length;
  const warningCount = problems.filter((p) => p.severity === "warning").length;

  return {
    rawStartups: parsedStartups.rows.length,
    uniqueStartups: startups.length,
    duplicateStartups,
    rawFounders: parsedFounders.rows.length,
    validFounders: totalFounders,
    sectorCounts,
    cityCounts,
    stageCounts,
    founderCoverage: {
      educationPct: pct(withEducation, totalFounders),
      pastCompaniesPct: pct(withPastCompanies, totalFounders),
      skillsPct: pct(withSkills, totalFounders),
      bioPct: pct(withBio, totalFounders),
    },
    problems,
    errorCount,
    warningCount,
    startups,
    founders: validFounders,
  };
}

function formatBreakdown(counts: Record<string, number>): string {
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) {
    return "  (none)";
  }
  return entries.map(([key, count]) => `  - ${key}: ${count}`).join("\n");
}

export function printQualityReport(report: ValidationReport): void {
  console.log("=== OutreachOS Data Quality Report ===");
  console.log(
    `Startups: ${report.uniqueStartups} unique (raw: ${report.rawStartups}, deduped: ${report.duplicateStartups})`
  );
  console.log(
    `Founders: ${report.validFounders} valid (raw: ${report.rawFounders})`
  );
  console.log("\nBy Sector:");
  console.log(formatBreakdown(report.sectorCounts));
  console.log("\nBy City:");
  console.log(formatBreakdown(report.cityCounts));
  console.log("\nBy Stage:");
  console.log(formatBreakdown(report.stageCounts));
  console.log("\nFounder Field Completeness:");
  console.log(`  - education: ${report.founderCoverage.educationPct}%`);
  console.log(
    `  - past_companies: ${report.founderCoverage.pastCompaniesPct}%`
  );
  console.log(`  - skills: ${report.founderCoverage.skillsPct}%`);
  console.log(`  - bio: ${report.founderCoverage.bioPct}%`);
  console.log(
    `\nProblems (${report.errorCount} error(s), ${report.warningCount} warning(s)):`
  );

  if (report.problems.length === 0) {
    console.log("  (none)");
  } else {
    for (const problem of report.problems) {
      console.log(
        `  [${problem.severity.toUpperCase()}] ${problem.file}:${problem.lineNumber} - ${problem.message}`
      );
    }
  }
}

const isMain =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const report = validateDataFiles();
  printQualityReport(report);
  if (report.errorCount > 0) {
    process.exitCode = 1;
  }
}
