import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { sqlite } from "../db/index.ts";
import {
  canonicalizeInstitution,
  extractFacts,
  extractFactsHeuristic,
  extractFactsWithMeta,
  filterVerifiedFacts,
  loadDbVocabulary,
} from "../lib/extract.ts";

after(() => {
  sqlite.close();
});

const SAMPLE_CV = `Aarav Sharma
aarav@iitb.ac.in | Bengaluru

Education
B.Tech Computer Science, IIT Bombay (IITB), 2022 - 2026 | CGPA: 8.9/10

Experience
Software Engineering Intern, Flipkart | May 2025 - Jul 2025
• Built low-latency voice AI service in Python and FastAPI

Skills
Languages: Python, TypeScript | SQLite • Next.js

Projects
IndicAgent — Real-time developer tooling and agent workflows

Interests
Voice AI, Fintech infrastructure`;

describe("canonicalizeInstitution", () => {
  it("normalizes Indian college aliases to canonical forms", () => {
    assert.equal(canonicalizeInstitution("IIT Bombay (IITB)"), "IIT Bombay");
    assert.equal(
      canonicalizeInstitution("Indian Institute of Technology Madras"),
      "IIT Madras"
    );
    assert.equal(canonicalizeInstitution("  IIT-Delhi (IITD) "), "IIT Delhi");
    assert.equal(
      canonicalizeInstitution("National Institute of Technology Tiruchirappalli"),
      "NIT Trichy"
    );
  });
});

describe("filterVerifiedFacts anti-hallucination check", () => {
  it("drops facts whose source_snippet is not a verbatim substring of input text", () => {
    const sourceText =
      "B.Tech Computer Science at IIT Madras. Built backend APIs in TypeScript.";

    const filtered = filterVerifiedFacts(
      [
        {
          type: "education",
          value: "Indian Institute of Technology Madras",
          source_snippet: "B.Tech Computer Science at IIT Madras",
        },
        {
          type: "education",
          value: "Stanford University",
          source_snippet: "Graduated from Stanford University",
        },
        {
          type: "skill",
          value: "TypeScript",
          source_snippet: "Built backend APIs with TypeScript",
        },
        {
          type: "skill",
          value: "Rust",
          source_snippet: "   ",
        },
      ],
      sourceText
    );

    assert.deepEqual(filtered, [
      {
        type: "education",
        value: "IIT Madras",
        source_snippet: "B.Tech Computer Science at IIT Madras",
      },
    ]);
  });
});

describe("extractFactsHeuristic", () => {
  it("extracts normalized facts across CV sections using database vocabulary", () => {
    const vocab = loadDbVocabulary();
    const facts = extractFactsHeuristic(SAMPLE_CV, vocab);

    assert.ok(
      facts.some((f) => f.type === "education" && f.value === "IIT Bombay")
    );
    assert.ok(facts.some((f) => f.type === "company" && f.value === "Flipkart"));
    assert.ok(facts.some((f) => f.type === "skill" && f.value === "Python"));
    assert.ok(facts.some((f) => f.type === "skill" && f.value === "TypeScript"));
    assert.ok(facts.some((f) => f.type === "skill" && f.value === "SQLite"));
    assert.ok(facts.some((f) => f.type === "skill" && f.value === "Next.js"));
    assert.ok(
      facts.some(
        (f) =>
          f.type === "project" &&
          f.value === "IndicAgent — Real-time developer tooling and agent workflows"
      )
    );
    assert.ok(
      facts.some(
        (f) => f.type === "interest" && f.value.toLowerCase() === "voice ai"
      )
    );

    for (const fact of facts) {
      assert.ok(
        SAMPLE_CV.includes(fact.source_snippet),
        `Expected snippet "${fact.source_snippet}" to be a substring of SAMPLE_CV`
      );
    }
  });
});

describe("extractFacts with Ollama and fallback behavior", () => {
  it("returns [] on blank input without hitting network", async () => {
    let called = false;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      called = true;
      return new Response("{}");
    }) as typeof fetch;

    try {
      const facts = await extractFacts("   \n  ");
      assert.deepEqual(facts, []);
      assert.equal(called, false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("validates Ollama JSON with zod and drops hallucinated snippets", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          response: JSON.stringify({
            facts: [
              {
                type: "education",
                value: "IIT Bombay (IITB)",
                source_snippet: "IIT Bombay (IITB)",
              },
              {
                type: "company",
                value: "Google",
                source_snippet: "Software Engineer at Google",
              },
              {
                type: "skill",
                value: "Python",
                source_snippet: "Python, TypeScript",
              },
            ],
          }),
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )) as typeof fetch;

    try {
      const result = await extractFactsWithMeta(SAMPLE_CV, {
        ollamaUrl: "http://mock-ollama.local",
        model: "qwen2.5:3b",
      });
      assert.equal(result.method, "ollama");
      assert.deepEqual(result.facts, [
        {
          type: "education",
          value: "IIT Bombay",
          source_snippet: "IIT Bombay (IITB)",
        },
        {
          type: "skill",
          value: "Python",
          source_snippet: "Python, TypeScript",
        },
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("falls back to heuristic parser when Ollama returns invalid JSON or fails", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ response: "{not valid json" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;

    try {
      const result = await extractFactsWithMeta(SAMPLE_CV, {
        ollamaUrl: "http://mock-ollama.local",
      });
      assert.equal(result.method, "heuristic");
      assert.ok(
        result.facts.some(
          (f) => f.type === "education" && f.value === "IIT Bombay"
        )
      );
      assert.ok(
        result.facts.some((f) => f.type === "company" && f.value === "Flipkart")
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
