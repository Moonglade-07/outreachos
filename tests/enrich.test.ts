import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { sqlite } from "../db/index.ts";
import {
  mapVerifierOutcome,
  maskEmail,
  resolveEnrichmentMode,
  runEnrichment,
  splitFounderName,
  type VerifierFindResponse,
} from "../scripts/enrich-emails.ts";

after(() => {
  sqlite.close();
});

describe("splitFounderName", () => {
  it("handles standard two-part, multi-part, single-word, and suffixed names", () => {
    assert.deepEqual(splitFounderName("Soham Ganatra"), {
      first: "Soham",
      last: "Ganatra",
    });
    assert.deepEqual(splitFounderName("Ranjith B R"), {
      first: "Ranjith",
      last: "B R",
    });
    assert.deepEqual(splitFounderName("Ranjith"), {
      first: "Ranjith",
      last: "",
    });
    assert.deepEqual(splitFounderName("Dr. Rahul Sharma Jr."), {
      first: "Rahul",
      last: "Sharma",
    });
  });
});

describe("resolveEnrichmentMode", () => {
  it("defaults to pattern_only when VERIFIER_SMTP is off or unset", () => {
    assert.equal(resolveEnrichmentMode(undefined), "pattern_only");
    assert.equal(resolveEnrichmentMode("off"), "pattern_only");
    assert.equal(resolveEnrichmentMode("on"), "smtp_on");
  });
});

describe("mapVerifierOutcome", () => {
  const baseResponse: VerifierFindResponse = {
    first: "Rahul",
    last: "Sharma",
    domain: "acme.com",
    mx: "valid",
    mx_hosts: ["mx.acme.com"],
    catch_all: false,
    port_25_blocked: false,
    candidates: [
      {
        email: "rahul.sharma@acme.com",
        pattern: "first.last",
        score: 100,
        pattern_prior: 0.35,
        mx: "valid",
        smtp: "accepted",
        catch_all: false,
        notes: [],
      },
    ],
  };

  it("maps verified, catch_all, pattern_guess, rejected, and invalid_domain", () => {
    assert.equal(
      mapVerifierOutcome(baseResponse, "smtp_on").status,
      "verified"
    );

    assert.equal(
      mapVerifierOutcome(
        {
          ...baseResponse,
          catch_all: true,
          candidates: [{ ...baseResponse.candidates[0], score: 60, catch_all: true }],
        },
        "smtp_on"
      ).status,
      "catch_all"
    );

    assert.equal(
      mapVerifierOutcome(
        {
          ...baseResponse,
          candidates: [
            { ...baseResponse.candidates[0], score: 60, smtp: "unreachable" },
          ],
        },
        "pattern_only"
      ).status,
      "pattern_guess"
    );

    const rejected = mapVerifierOutcome(
      {
        ...baseResponse,
        candidates: [{ ...baseResponse.candidates[0], score: 5, smtp: "rejected" }],
      },
      "smtp_on"
    );
    assert.equal(rejected.status, "rejected");
    assert.equal(rejected.email, null);

    const invalid = mapVerifierOutcome(
      { ...baseResponse, mx: "invalid_domain" },
      "pattern_only"
    );
    assert.equal(invalid.status, "invalid_domain");
    assert.equal(invalid.email, null);
  });
});

describe("maskEmail", () => {
  it("masks local part keeping only initial character", () => {
    assert.equal(maskEmail("jane@composio.dev"), "j***@composio.dev");
    assert.equal(maskEmail("soham.ganatra@composio.dev"), "s***@composio.dev");
  });
});

describe("offline verifier handling", () => {
  it("returns offline=true and exits cleanly when verifier is unreachable", async () => {
    const res = await runEnrichment({
      verifierUrl: "http://127.0.0.1:19999",
    });
    assert.equal(res.offline, true);
    assert.equal(res.rows.length, 0);
  });
});
