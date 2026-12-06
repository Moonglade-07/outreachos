import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { inArray } from "drizzle-orm";
import { db, sqlite } from "../db/index.ts";
import { startups } from "../db/schema.ts";
import { normaliseDomain, parseCsv, splitPipeList } from "../lib/csv.ts";
import { SEED_FILES, seedFromCsv } from "../scripts/seed.ts";
import { validateDataFiles } from "../scripts/validate-data.ts";

after(() => {
  sqlite.close();
});

describe("normaliseDomain", () => {
  it("lowercases and strips protocol, www, port, path, and query", () => {
    assert.equal(
      normaliseDomain("HTTPS://WWW.Razorpay.COM/careers?ref=1"),
      "razorpay.com"
    );
    assert.equal(normaliseDomain("http://www.zepto.co.in/"), "zepto.co.in");
    assert.equal(normaliseDomain("www.zerodha.com"), "zerodha.com");
    assert.equal(normaliseDomain("  CRED.club  "), "cred.club");
    assert.equal(normaliseDomain("testai.example:8080/jobs"), "testai.example");
    assert.equal(normaliseDomain(""), "");
    assert.equal(normaliseDomain(null), "");
  });

  it("normalises domains from data/sample-fake.csv", () => {
    const csvPath = path.resolve(process.cwd(), "data/sample-fake.csv");
    const parsed = parseCsv(fs.readFileSync(csvPath, "utf8"));
    assert.equal(parsed.errors.length, 0);
    assert.deepEqual(
      parsed.rows.map((r) => normaliseDomain(r.values.domain)),
      ["fakepaydemo.example", "mockcloud.invalid", "testai.example"]
    );
  });
});

describe("splitPipeList", () => {
  it("splits pipe-delimited values, trims whitespace, and drops empty items", () => {
    assert.deepEqual(splitPipeList("TypeScript | Rust | SQLite"), [
      "TypeScript",
      "Rust",
      "SQLite",
    ]);
    assert.deepEqual(splitPipeList(" | Go |  | Next.js | "), [
      "Go",
      "Next.js",
    ]);
    assert.deepEqual(splitPipeList("   "), []);
    assert.deepEqual(splitPipeList(undefined), []);
  });
});

describe("seed script fake-data isolation", () => {
  it("ignores data/sample-fake.csv, only targets startups.csv and founders.csv, and is idempotent", () => {
    assert.deepEqual(Object.values(SEED_FILES), [
      "data/startups.csv",
      "data/founders.csv",
    ]);

    const report = validateDataFiles();
    const first = seedFromCsv();
    const second = seedFromCsv();

    assert.equal(first.upsertedStartups, report.uniqueStartups);
    assert.equal(first.upsertedFounders, report.validFounders);
    assert.equal(second.totalStartups, first.totalStartups);
    assert.equal(second.totalFounders, first.totalFounders);

    const fakeMatches = db
      .select({ domain: startups.domain })
      .from(startups)
      .where(
        inArray(startups.domain, [
          "fakepaydemo.example",
          "mockcloud.invalid",
          "testai.example",
        ])
      )
      .all();
    assert.equal(fakeMatches.length, 0);
  });
});

describe("validateDataFiles", () => {
  it("rejects missing fields, dedupes domains, and catches missing startup_domain", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "outreachos-test-"));
    try {
      const startupsPath = path.join(tmpDir, "startups.csv");
      const foundersPath = path.join(tmpDir, "founders.csv");

      fs.writeFileSync(
        startupsPath,
        [
          "name,website,domain,sector,stage,city,team_size,why_good,source_url",
          "Alpha,https://www.alpha.example,HTTPS://WWW.Alpha.Example/,Fintech,Seed,Bengaluru,20,Strong team,https://alpha.example",
          "Alpha Dup,https://alpha.example,alpha.example,Fintech,Seed,Bengaluru,20,Duplicate domain,https://alpha.example",
          "Missing Why,,missing.example,AI,Seed,Pune,10,,https://missing.example",
        ].join("\n"),
        "utf8"
      );

      fs.writeFileSync(
        foundersPath,
        [
          "startup_domain,name,role,linkedin_url,bio,education,past_companies,skills,interests,source_url",
          "www.alpha.example,Asha Rao,CTO,,Built infra,IIT Madras,Razorpay | Postman,Go | SQLite,DevTools,https://alpha.example/team",
          "unknown.example,Orphan Founder,CEO,,,,,,,",
        ].join("\n"),
        "utf8"
      );

      const report = validateDataFiles(startupsPath, foundersPath);
      assert.equal(report.uniqueStartups, 1);
      assert.equal(report.duplicateStartups, 1);
      assert.equal(report.validFounders, 1);
      assert.equal(report.errorCount, 2);
      assert.equal(report.warningCount, 1);
      assert.equal(report.founderCoverage.educationPct, 100);
      assert.equal(report.founderCoverage.pastCompaniesPct, 100);
      assert.equal(report.founderCoverage.skillsPct, 100);
      assert.equal(report.founderCoverage.bioPct, 100);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
