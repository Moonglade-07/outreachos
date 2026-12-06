import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { sqlite } from "../db/index.ts";
import {
  getSimilarityMode,
  isHostedDemo,
  isLocalModelDisabled,
  isShowEmailsEnabled,
} from "../lib/config.ts";
import { isLocalModelAvailable } from "../lib/draft.ts";
import { extractFactsWithMeta } from "../lib/extract.ts";
import { matchLabel } from "../lib/match-config.ts";
import { scoreMatch, type MatchInputFact } from "../lib/match.ts";
import {
  computeFounderSimilarities,
  cosineSimilarity,
  lexicalJaccardSimilarity,
} from "../lib/similarity.ts";

after(() => {
  sqlite.close();
});

const BASE_FOUNDER = {
  id: 10,
  name: "Asha Rao",
  education: "B.Tech IIT Bombay (2018)",
  pastCompanies: ["Flipkart", "Setu"],
  skills: ["Python", "TypeScript", "React", "Node.js", "BigQuery", "Docker"],
  interests: ["voice AI", "fintech infrastructure", "developer tools"],
};

const BASE_STARTUP = {
  id: 20,
  name: "VoiceFin",
  sector: "Fintech / Voice",
  city: "Bengaluru",
  whyGood: "Building voice AI agents and fintech tools in Bengaluru",
};

describe("scoreMatch rule-based scoring", () => {
  it("scores same college only accurately", () => {
    const facts: MatchInputFact[] = [
      { id: 1, type: "education", value: "IIT Bombay (IITB)" },
    ];
    const result = scoreMatch(facts, BASE_FOUNDER, BASE_STARTUP);

    assert.equal(result.breakdown.same_college, 30);
    assert.equal(result.breakdown.same_past_company, 0);
    assert.equal(result.breakdown.skill_overlap, 0);
    assert.equal(result.reasons.length, 1);
    assert.deepEqual(result.reasons[0], {
      kind: "college",
      text: "Both studied at IIT Bombay",
      user_fact_id: 1,
      evidence: "B.Tech IIT Bombay (2018)",
      weight: 30,
    });
  });

  it("scores same company only accurately", () => {
    const facts: MatchInputFact[] = [
      { id: 2, type: "company", value: "Flipkart" },
    ];
    const result = scoreMatch(facts, BASE_FOUNDER, BASE_STARTUP);

    assert.equal(result.breakdown.same_past_company, 25);
    assert.equal(result.breakdown.same_college, 0);
    assert.equal(result.reasons.length, 1);
    assert.deepEqual(result.reasons[0], {
      kind: "company",
      text: "Both worked at Flipkart",
      user_fact_id: 2,
      evidence: "Flipkart",
      weight: 25,
    });
  });

  it("caps skill overlap points at 16 regardless of extra shared skills", () => {
    const facts: MatchInputFact[] = [
      { id: 1, type: "skill", value: "Python" },
      { id: 2, type: "skill", value: "TypeScript" },
      { id: 3, type: "skill", value: "React" },
      { id: 4, type: "skill", value: "Node.js" },
      { id: 5, type: "skill", value: "BigQuery" },
      { id: 6, type: "skill", value: "Docker" },
    ];
    const result = scoreMatch(facts, BASE_FOUNDER, BASE_STARTUP);

    assert.equal(result.reasons.length, 6);
    assert.equal(result.breakdown.skill_overlap, 16);
  });

  it("gives a zero/low score when there is no overlap", () => {
    const facts: MatchInputFact[] = [
      { id: 1, type: "education", value: "Harvard University" },
      { id: 2, type: "company", value: "Acme Bank" },
      { id: 3, type: "skill", value: "Ruby" },
      { id: 4, type: "interest", value: "biotech" },
    ];
    const result = scoreMatch(facts, BASE_FOUNDER, BASE_STARTUP);

    assert.equal(result.score, 0);
    assert.deepEqual(result.reasons, []);
  });

  it("matches across case, aliases, and punctuation differences", () => {
    const facts: MatchInputFact[] = [
      { id: 1, type: "education", value: "indian institute of technology, bombay" },
      { id: 2, type: "company", value: "flipkart pvt. ltd." },
      { id: 3, type: "skill", value: "react.js" },
      { id: 4, type: "skill", value: "node" },
      { id: 5, type: "skill", value: "Google BigQuery" },
      { id: 6, type: "project", value: "Moved to Bangalore" },
    ];
    const result = scoreMatch(facts, BASE_FOUNDER, BASE_STARTUP);

    assert.equal(result.breakdown.same_college, 30);
    assert.equal(result.breakdown.same_past_company, 25);
    assert.equal(result.breakdown.skill_overlap, 12);
    assert.equal(result.breakdown.same_city, 4);
    assert.ok(result.reasons.some((r) => r.kind === "skill" && r.text === "You both list React"));
    assert.ok(result.reasons.some((r) => r.kind === "skill" && r.text === "You both list Node.js"));
    assert.ok(result.reasons.some((r) => r.kind === "skill" && r.text === "You both list BigQuery"));
  });

  it("never produces any reason unless shared evidence exists on both sides", () => {
    const facts: MatchInputFact[] = [
      { id: 101, type: "education", value: "IIT Madras" },
      { id: 102, type: "education", value: "B.Tech in Computer Science" },
      { id: 103, type: "company", value: "OkCredit" },
      { id: 104, type: "skill", value: "Kotlin" },
      { id: 105, type: "interest", value: "quantum computing" },
    ];
    const founderWithOnlyEducation = {
      id: 11,
      name: "Ravi",
      education: "B.Tech in Computer Science, IIT Delhi",
      pastCompanies: [],
      skills: ["AI agents"],
      interests: ["climate"],
    };
    const result = scoreMatch(facts, founderWithOnlyEducation, {
      name: "CleanGrid",
      sector: "Climate",
      city: "Mumbai",
    });

    assert.equal(result.reasons.length, 0);
    assert.equal(result.score, 0);

    // Confirm valid reasons always link real user_fact_id and non-empty founder/startup evidence
    const validMatch = scoreMatch(
      [
        { id: 201, type: "education", value: "IIT Bombay" },
        { id: 202, type: "skill", value: "Python" },
      ],
      BASE_FOUNDER,
      BASE_STARTUP
    );
    for (const reason of validMatch.reasons) {
      assert.equal(typeof reason.user_fact_id, "number");
      assert.ok(reason.evidence.trim().length > 0);
    }
  });

  it("clamps normalized scores strictly within 0-100", () => {
    const low = scoreMatch([], BASE_FOUNDER, BASE_STARTUP, {
      semanticSimilarity: -0.5,
    });
    assert.equal(low.score, 0);

    const maxFacts: MatchInputFact[] = [
      { id: 1, type: "education", value: "IIT Bombay" },
      { id: 2, type: "company", value: "Flipkart" },
      { id: 3, type: "skill", value: "Python" },
      { id: 4, type: "skill", value: "TypeScript" },
      { id: 5, type: "skill", value: "React" },
      { id: 6, type: "skill", value: "Node.js" },
      { id: 7, type: "skill", value: "Docker" },
      { id: 8, type: "interest", value: "voice AI" },
      { id: 9, type: "interest", value: "fintech infrastructure" },
      { id: 10, type: "interest", value: "developer tools" },
      { id: 11, type: "project", value: "Built in Bengaluru" },
    ];
    const high = scoreMatch(maxFacts, BASE_FOUNDER, BASE_STARTUP, {
      semanticSimilarity: 1.5,
      similarityMode: "semantic",
    });
    assert.equal(high.score, 100);
    assert.ok(high.score >= 0 && high.score <= 100);
  });

  it("produces deterministic score and weight-sorted reason ordering regardless of fact order", () => {
    const ordered: MatchInputFact[] = [
      { id: 1, type: "project", value: "Bengaluru" },
      { id: 2, type: "skill", value: "Python" },
      { id: 3, type: "interest", value: "voice AI" },
      { id: 4, type: "company", value: "Flipkart" },
      { id: 5, type: "education", value: "IIT Bombay" },
    ];
    const reversed = [...ordered].reverse();

    const r1 = scoreMatch(ordered, BASE_FOUNDER, BASE_STARTUP, {
      semanticSimilarity: 0.4,
      similarityMode: "lexical",
    });
    const r2 = scoreMatch(reversed, BASE_FOUNDER, BASE_STARTUP, {
      semanticSimilarity: 0.4,
      similarityMode: "lexical",
    });

    assert.equal(r1.score, r2.score);
    assert.deepEqual(
      r1.reasons.map((r) => `${r.kind}:${r.weight}:${r.text}`),
      r2.reasons.map((r) => `${r.kind}:${r.weight}:${r.text}`)
    );
    for (let i = 1; i < r1.reasons.length; i++) {
      assert.ok(r1.reasons[i - 1].weight >= r1.reasons[i].weight);
    }
  });

  it("completely ignores coursework facts during matching", () => {
    const facts: MatchInputFact[] = [
      { id: 1, type: "coursework", value: "IIT Bombay" },
      { id: 2, type: "coursework", value: "Python" },
      { id: 3, type: "coursework", value: "Flipkart" },
      { id: 4, type: "coursework", value: "voice AI" },
      { id: 5, type: "coursework", value: "Bengaluru" },
    ];
    const result = scoreMatch(facts, BASE_FOUNDER, BASE_STARTUP);

    assert.equal(result.score, 0);
    assert.deepEqual(result.reasons, []);
    assert.equal(result.breakdown.raw_score, 0);
  });
});

describe("similarity helpers", () => {
  it("computes lexical Jaccard minus stopwords and cosine similarity cleanly", () => {
    const simOverlap = lexicalJaccardSimilarity(
      "Python voice AI fintech infrastructure",
      "Built voice AI systems in Python for fintech"
    );
    const simDisjoint = lexicalJaccardSimilarity(
      "Python fintech",
      "Rust biotech genomics"
    );
    assert.ok(simOverlap > 0.3);
    assert.equal(simDisjoint, 0);
    assert.equal(Math.round(cosineSimilarity([1, 0], [1, 0]) * 100) / 100, 1);
    assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  });
});

describe("matchLabel thresholds", () => {
  it("maps Strong >= 35, Good >= 20, Fair >= 8, and Low < 8", () => {
    assert.equal(matchLabel(100), "Strong");
    assert.equal(matchLabel(42), "Strong");
    assert.equal(matchLabel(35), "Strong");
    assert.equal(matchLabel(34), "Good");
    assert.equal(matchLabel(20), "Good");
    assert.equal(matchLabel(19), "Fair");
    assert.equal(matchLabel(8), "Fair");
    assert.equal(matchLabel(7), "Low");
    assert.equal(matchLabel(0), "Low");
    assert.equal(matchLabel(-5), "Low");
  });
});

describe("hosted-demo runtime flags and lexical similarity mode", () => {
  it("resolves SIMILARITY_MODE default to semantic and switches cleanly to lexical", async () => {
    const prevMode = process.env.SIMILARITY_MODE;
    try {
      delete process.env.SIMILARITY_MODE;
      assert.equal(getSimilarityMode(), "semantic");

      process.env.SIMILARITY_MODE = "lexical";
      assert.equal(getSimilarityMode(), "lexical");

      const result = await computeFounderSimilarities(
        [
          { id: 1, type: "skill", value: "Python" },
          { id: 2, type: "interest", value: "voice AI" },
        ],
        [
          {
            founderId: 101,
            bio: "Building voice AI tools in Python",
            skills: ["Python"],
            interests: ["voice AI"],
            whyGood: "voice AI startup",
          },
          {
            founderId: 102,
            bio: "Hardware logistics supply chain",
            skills: ["SolidWorks"],
            interests: ["robotics"],
            whyGood: "warehousing",
          },
        ]
      );

      assert.equal(result.mode, "lexical");
      assert.ok((result.scores.get(101) ?? 0) > (result.scores.get(102) ?? 0));

      const matched = scoreMatch(
        [{ id: 1, type: "skill", value: "Python" }],
        BASE_FOUNDER,
        BASE_STARTUP,
        {
          semanticSimilarity: result.scores.get(101) ?? 0,
          similarityMode: result.mode,
        }
      );
      assert.equal(matched.breakdown.similarity_mode, "lexical");
    } finally {
      if (prevMode === undefined) {
        delete process.env.SIMILARITY_MODE;
      } else {
        process.env.SIMILARITY_MODE = prevMode;
      }
    }
  });

  it("enforces SHOW_EMAILS=false when HOSTED_DEMO=true and exposes runtime flags", () => {
    assert.equal(isShowEmailsEnabled("true", "false"), true);
    assert.equal(isShowEmailsEnabled("true", "true"), false);
    assert.equal(isShowEmailsEnabled("false", "true"), false);
    assert.equal(isHostedDemo("true"), true);
    assert.equal(isHostedDemo("false"), false);
    assert.equal(isLocalModelDisabled("true"), true);
    assert.equal(isLocalModelDisabled("false"), false);
  });

  it("skips Ollama network requests completely when DISABLE_LOCAL_MODEL=true", async () => {
    const prevDisable = process.env.DISABLE_LOCAL_MODEL;
    const prevFetch = globalThis.fetch;
    let fetchCount = 0;

    globalThis.fetch = (async () => {
      fetchCount += 1;
      throw new Error("Network call should not happen when DISABLE_LOCAL_MODEL=true");
    }) as typeof fetch;

    try {
      process.env.DISABLE_LOCAL_MODEL = "true";
      assert.equal(await isLocalModelAvailable("http://127.0.0.1:11434"), false);

      const extracted = await extractFactsWithMeta(
        "EDUCATION\nIIT Bombay\nSKILLS\nPython, TypeScript",
        { vocabulary: { institutions: ["IIT Bombay"], companies: [], skillsAndInterests: ["Python", "TypeScript"] } }
      );
      assert.equal(extracted.method, "heuristic");
      assert.ok(extracted.facts.length > 0);
      assert.equal(fetchCount, 0);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevDisable === undefined) {
        delete process.env.DISABLE_LOCAL_MODEL;
      } else {
        process.env.DISABLE_LOCAL_MODEL = prevDisable;
      }
    }
  });
});
