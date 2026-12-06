import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, it } from "node:test";
import { sqlite } from "../db/index.ts";
import { OLLAMA_EXTRACT_TIMEOUT_MS } from "../lib/config.ts";
import { buildInterestSuggestions } from "../lib/interests.ts";
import {
  canonicalizeInstitution,
  extractFacts,
  extractFactsHeuristic,
  extractFactsWithMeta,
  filterVerifiedFacts,
  formatSectionLabelledText,
  loadDbVocabulary,
  preprocessCvText,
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

  it("preserves full institution names without truncating substrings like Mesra", () => {
    const vocab = loadDbVocabulary();
    const cv = `Education
Birla Institute of Technology, Mesra
B.Tech in Computer Science and Engineering | 2022 - 2026`;
    const facts = extractFactsHeuristic(cv, vocab);
    const education = facts
      .filter((f) => f.type === "education")
      .map((f) => f.value);
    assert.ok(education.includes("Birla Institute of Technology, Mesra"));
    assert.ok(!education.some((e) => e.includes("sra") && !e.includes("Mesra")));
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

describe("sample-cv.txt quality regression checks", () => {
  const fixturePath = path.resolve(
    process.cwd(),
    "tests/fixtures/sample-cv.txt"
  );
  const sampleCvFixture = fs.readFileSync(fixturePath, "utf8");

  it("joins wrapped lines and strips headers/fragments", () => {
    const preprocessed = preprocessCvText(sampleCvFixture);
    assert.ok(
      preprocessed.includes(
        "Final-year engineering student passionate for innovation and building meaningful AI solutions. Demonstrates strong technical proficiency."
      )
    );

    const labelled = formatSectionLabelledText(sampleCvFixture);
    assert.ok(labelled.includes("[SECTION: EXPERIENCE]"));
    assert.ok(labelled.includes("[SECTION: SKILLS]"));
  });

  it("extracts accurate companies, skills, education, coursework, and projects without false positives", () => {
    const vocab = loadDbVocabulary();
    const facts = extractFactsHeuristic(sampleCvFixture, vocab);

    const companies = facts
      .filter((f) => f.type === "company")
      .map((f) => f.value);
    assert.deepEqual(companies, ["OkCredit", "Tata Steel"]);
    assert.ok(!companies.includes("Google"));
    assert.ok(!companies.includes("Data Engineering Trainee"));

    const skills = facts
      .filter((f) => f.type === "skill")
      .map((f) => f.value);
    for (const expectedSkill of [
      "Kotlin",
      "Jetpack Compose",
      "Express.js",
      "Pandas",
      "Retrofit",
      "Python",
      "TypeScript",
      "Google Sheets",
      "BigQuery",
      "GCP",
    ]) {
      assert.ok(
        skills.includes(expectedSkill),
        `Expected skill "${expectedSkill}" in ${JSON.stringify(skills)}`
      );
    }
    assert.ok(!skills.includes("Google BigQuery"));
    assert.ok(!skills.includes("Data Structures"));
    assert.ok(!skills.includes("Operating Systems"));

    const coursework = facts
      .filter((f) => f.type === "coursework")
      .map((f) => f.value);
    assert.deepEqual(coursework, [
      "Data Structures",
      "Algorithms",
      "Operating Systems",
    ]);

    for (const blocked of [
      "engineering",
      "design",
      "software engineering",
      "development",
      "systems",
      "proficiency.",
    ]) {
      assert.ok(
        !skills.some((s) => s.toLowerCase() === blocked),
        `Unexpected stopword/fragment "${blocked}" in skills`
      );
    }

    const education = facts
      .filter((f) => f.type === "education")
      .map((f) => f.value);
    assert.ok(education.includes("NIT Surathkal"));
    assert.ok(education.includes("B.Tech in Computer Science and Engineering"));
    assert.ok(!education.some((e) => /coursework|data structures/i.test(e)));

    const projects = facts
      .filter((f) => f.type === "project")
      .map((f) => f.value);
    assert.deepEqual(projects, [
      "EatUp — Hyperlocal Food Delivery",
      "PulseBoard (Express.js, React, PostgreSQL)",
      "InsightFlow (Python, FastAPI, Ollama)",
    ]);

    const asciiCv = sampleCvFixture.replace(/–|—/g, "-");
    const asciiFacts = extractFactsHeuristic(asciiCv, vocab);
    assert.deepEqual(
      asciiFacts.filter((f) => f.type === "project").map((f) => f.value),
      [
        "EatUp - Hyperlocal Food Delivery",
        "PulseBoard (Express.js, React, PostgreSQL)",
        "InsightFlow (Python, FastAPI, Ollama)",
      ]
    );
    assert.deepEqual(
      asciiFacts.filter((f) => f.type === "company").map((f) => f.value),
      ["OkCredit", "Tata Steel"]
    );

    for (const fact of facts) {
      assert.ok(fact.value.length >= 3 && fact.value.length <= 120);
      assert.ok(!/^[a-z].*\.$/.test(fact.value));
      assert.ok(
        ![
          "PROFILE",
          "EDUCATION",
          "EXPERIENCE",
          "PROJECTS",
          "SKILLS & EXPERTISE",
          "ACHIEVEMENTS",
        ].includes(fact.value.toUpperCase())
      );
    }
  });

  it("splits skills cleanly around parentheses, merges aliases, drops unbalanced brackets, and isolates coursework", () => {
    const vocab = loadDbVocabulary();
    const cv = `Education
IIT Bombay
Relevant Coursework: DSA, DBMS, Operating Systems, Computer Networks, OOP & Design Patterns, Machine Learning

Skills
Mobile: Android (Jetpack Compose, Room, Retrofit)
Web: React.js, React, Node.js, Node, Broken (Unclosed
Data: Google BigQuery, BigQuery`;

    const facts = extractFactsHeuristic(cv, vocab);
    const skills = facts
      .filter((f) => f.type === "skill")
      .map((f) => f.value);
    const coursework = facts
      .filter((f) => f.type === "coursework")
      .map((f) => f.value);

    for (const expected of [
      "Android",
      "Jetpack Compose",
      "Room",
      "Retrofit",
      "React",
      "Node.js",
      "BigQuery",
    ]) {
      assert.ok(skills.includes(expected), `Expected ${expected} in ${JSON.stringify(skills)}`);
    }
    assert.equal(skills.filter((s) => s === "React").length, 1);
    assert.equal(skills.filter((s) => s === "Node.js").length, 1);
    assert.equal(skills.filter((s) => s === "BigQuery").length, 1);
    assert.ok(!skills.some((s) => /React\.js|Node$|Google BigQuery|Broken|Unclosed|Machine Learning|Operating Systems|DBMS|DSA/.test(s)));

    assert.deepEqual(coursework, [
      "DSA",
      "DBMS",
      "Operating Systems",
      "Computer Networks",
      "OOP & Design Patterns",
      "Machine Learning",
    ]);
  });

  it("trims trailing location text after a comma on dash-separated project titles", () => {
    const vocab = loadDbVocabulary();
    const cv = `Experience
Future Founders Internship @ OkCredit | Dec 2024 – Jan 2025
EatUp — Hyperlocal Food Delivery, Jadugora, Jharkhand
EatUp - Hyperlocal Food Delivery (Kotlin, Jetpack Compose), Bengaluru, India`;

    const facts = extractFactsHeuristic(cv, vocab);
    const projects = facts
      .filter((f) => f.type === "project")
      .map((f) => f.value);
    assert.deepEqual(projects, [
      "EatUp — Hyperlocal Food Delivery",
      "EatUp - Hyperlocal Food Delivery (Kotlin, Jetpack Compose)",
    ]);
  });

  it("applies header, fragment, product-company, and stopword filters to Ollama results, scopes prompt to Skills/Experience/Projects with num_ctx 2048", async () => {
    assert.equal(OLLAMA_EXTRACT_TIMEOUT_MS, 25_000);
    const originalFetch = globalThis.fetch;
    let capturedBody: {
      prompt?: string;
      options?: { temperature?: number; num_ctx?: number };
    } = {};

    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      if (typeof init?.body === "string") {
        capturedBody = JSON.parse(init.body);
      }
      return new Response(
        JSON.stringify({
          response: JSON.stringify({
            facts: [
              {
                type: "company",
                value: "Google",
                source_snippet:
                  "Tracked merchant onboarding KPIs in Google Sheets and Google BigQuery pipelines on GCP",
              },
              {
                type: "company",
                value: "Data Engineering Trainee",
                source_snippet:
                  "Data Engineering Trainee | Tata Steel — Vocational Training",
              },
              {
                type: "company",
                value: "OkCredit",
                source_snippet: "Future Founders Internship @ OkCredit",
              },
              {
                type: "skill",
                value: "Kotlin",
                source_snippet:
                  "Languages: Java, Kotlin, Python, TypeScript, SQL",
              },
              {
                type: "skill",
                value: "software engineering",
                source_snippet: "Final-year engineering student",
              },
              {
                type: "education",
                value: "ACHIEVEMENTS",
                source_snippet: "ACHIEVEMENTS",
              },
              {
                type: "skill",
                value: "proficiency.",
                source_snippet: "proficiency.",
              },
              {
                type: "project",
                value: "Languages: TypeScript, SQL",
                source_snippet: "Languages: TypeScript, SQL",
              },
            ],
          }),
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    try {
      const result = await extractFactsWithMeta(sampleCvFixture, {
        ollamaUrl: "http://mock-ollama.local",
        model: "qwen2.5:3b",
      });
      assert.equal(result.method, "ollama");
      assert.equal(typeof result.durationMs, "number");
      assert.equal(capturedBody.options?.num_ctx, 2048);
      assert.ok(capturedBody.prompt?.includes("[SECTION: EXPERIENCE]"));
      assert.ok(capturedBody.prompt?.includes("[SECTION: PROJECTS]"));
      assert.ok(capturedBody.prompt?.includes("[SECTION: SKILLS]"));
      assert.ok(!capturedBody.prompt?.includes("Final-year engineering student"));
      assert.ok(!capturedBody.prompt?.includes("National Institute of Technology, Surathkal"));
      assert.ok(!capturedBody.prompt?.includes("Winner at Campus AI Hackathon"));

      const items = result.facts.map((f) => `${f.type}:${f.value}`);
      assert.ok(items.includes("company:OkCredit"));
      assert.ok(items.includes("skill:Kotlin"));
      assert.ok(items.includes("education:NIT Surathkal"));
      assert.ok(!items.includes("company:Google"));
      assert.ok(!items.includes("company:Data Engineering Trainee"));
      assert.ok(!items.includes("skill:software engineering"));
      assert.ok(!items.includes("education:ACHIEVEMENTS"));
      assert.ok(!items.includes("skill:proficiency."));
      assert.ok(!items.includes("project:Languages: TypeScript, SQL"));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("returns parallel heuristic facts immediately when Ollama exceeds timeout", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = ((_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("too slow")), 2000);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new DOMException("Aborted", "AbortError"));
        });
      })) as typeof fetch;

    try {
      const result = await extractFactsWithMeta(sampleCvFixture, {
        ollamaUrl: "http://mock-ollama.local",
        timeoutMs: 25,
      });
      assert.equal(result.method, "heuristic");
      assert.ok(result.durationMs < 500, `Expected quick timeout fallback, got ${result.durationMs}ms`);
      assert.ok(result.facts.some((f) => f.type === "company" && f.value === "OkCredit"));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("buildInterestSuggestions", () => {
  it("combines distinct startup sectors with fixed options and orders skill-matched options first", () => {
    const suggestions = buildInterestSuggestions(
      ["AI / Devtools", "AI / Voice", "Fintech / AI", "Healthtech", "Fintech / Wealthtech"],
      ["LangChain", "Python"]
    );

    assert.ok(suggestions.includes("AI agents"));
    assert.ok(suggestions.includes("climate"));
    assert.ok(suggestions.includes("Wealthtech"));
    assert.ok(suggestions.includes("mobile apps"));

    const aiAgentsIdx = suggestions.indexOf("AI agents");
    const climateIdx = suggestions.indexOf("climate");
    assert.ok(aiAgentsIdx !== -1 && climateIdx !== -1 && aiAgentsIdx < climateIdx);
  });
});
