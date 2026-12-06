import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { db, sqlite } from "../db/index.ts";
import { drafts, founders } from "../db/schema.ts";
import { checkDraft } from "../lib/claim-guard.ts";
import { buildTemplateDraft } from "../lib/draft.ts";
import { formatDraftBody, DRAFT_TONES, type EvidenceRef, type StructuredDraft } from "../lib/draft-types.ts";
import { buildEvidence } from "../lib/evidence.ts";
import { SendError, sendTestDraft } from "../lib/send.ts";
import { seedDemoUser } from "../scripts/seed-demo-user.ts";

after(() => {
  sqlite.close();
});

const SAMPLE_EVIDENCE: EvidenceRef[] = [
  { id: "u:1", side: "user", kind: "education", text: "IIT Bombay" },
  { id: "u:2", side: "user", kind: "company", text: "Flipkart" },
  { id: "u:3", side: "user", kind: "skill", text: "Python" },
  { id: "f:2:education:0", side: "founder", kind: "education", text: "IIT Bombay" },
  { id: "f:2:skill:0", side: "founder", kind: "skill", text: "AI agents" },
  { id: "s:1:sector", side: "startup", kind: "sector", text: "AI / Devtools" },
];

const ALLOWED_NAMES = ["Demo Student", "Demo", "Student", "Karan Vaidya", "Karan", "Vaidya", "Composio"];

describe("checkDraft claim guard", () => {
  it("1. allows a valid structured claim citing real evidence IDs", () => {
    const draft: StructuredDraft = {
      subject: "Quick note about Composio",
      sentences: [
        { text: "Hi Karan,", kind: "neutral", evidence_ids: [] },
        {
          text: "I study at IIT Bombay and work with Python.",
          kind: "claim",
          evidence_ids: ["u:1", "u:3"],
        },
        {
          text: "Would you be open to a 15-minute chat?",
          kind: "neutral",
          evidence_ids: [],
        },
        {
          text: "Thanks,\nDemo Student",
          kind: "neutral",
          evidence_ids: [],
        },
      ],
    };

    const result = checkDraft(draft, SAMPLE_EVIDENCE, ALLOWED_NAMES);
    assert.equal(result.ok, true);
    assert.deepEqual(result.flags, []);
  });

  it("2. flags an invented company name as unsupported entity", () => {
    const draft: StructuredDraft = {
      subject: "Quick note about Composio",
      sentences: [
        {
          text: "I previously worked at Stripe on payment APIs.",
          kind: "claim",
          evidence_ids: ["u:2"],
        },
      ],
    };

    const result = checkDraft(draft, SAMPLE_EVIDENCE, ALLOWED_NAMES);
    assert.equal(result.ok, false);
    assert.ok(result.flags.some((f) => f.type === "unsupported entity" && f.detail.includes("Stripe")));
  });

  it("3. flags an invented number ('3 years at Google') as unsupported number", () => {
    const draft: StructuredDraft = {
      subject: "Quick note",
      sentences: [
        {
          text: "I worked at Google for 3 years.",
          kind: "claim",
          evidence_ids: ["u:2"],
        },
      ],
    };

    const result = checkDraft(draft, SAMPLE_EVIDENCE, ALLOWED_NAMES);
    assert.equal(result.ok, false);
    assert.ok(result.flags.some((f) => f.type === "unsupported number" && f.detail.includes("3")));
    assert.ok(result.flags.some((f) => f.type === "unsupported entity" && f.detail.includes("Google")));
  });

  it("4. flags an unknown evidence id", () => {
    const draft: StructuredDraft = {
      subject: "Quick note",
      sentences: [
        {
          text: "I study at IIT Bombay.",
          kind: "claim",
          evidence_ids: ["u:99999"],
        },
      ],
    };

    const result = checkDraft(draft, SAMPLE_EVIDENCE, ALLOWED_NAMES);
    assert.equal(result.ok, false);
    assert.ok(result.flags.some((f) => f.type === "unknown evidence" && f.detail.includes("u:99999")));
  });

  it("5. flags unbacked flattery and superlatives", () => {
    const draft: StructuredDraft = {
      subject: "Quick note",
      sentences: [
        {
          text: "Composio is a world-class and revolutionary company and I love what you do.",
          kind: "claim",
          evidence_ids: ["s:1:sector"],
        },
      ],
    };

    const result = checkDraft(draft, SAMPLE_EVIDENCE, ALLOWED_NAMES);
    assert.equal(result.ok, false);
    const flatteryFlags = result.flags.filter((f) => f.type === "unsupported flattery");
    assert.ok(flatteryFlags.length >= 2);
  });

  it("6. flags false mutual-connection or prior-meeting claims", () => {
    const draft: StructuredDraft = {
      subject: "Quick note",
      sentences: [
        {
          text: "Our mutual friend suggested I reach out after we met at a meetup.",
          kind: "claim",
          evidence_ids: ["u:1"],
        },
      ],
    };

    const result = checkDraft(draft, SAMPLE_EVIDENCE, ALLOWED_NAMES);
    assert.equal(result.ok, false);
    assert.ok(result.flags.some((f) => f.type === "false relationship"));
  });

  it("7. flags a neutral sentence containing a smuggled fact", () => {
    const draft: StructuredDraft = {
      subject: "Quick note",
      sentences: [
        {
          text: "Hi Karan, I know Python from IIT Bombay.",
          kind: "neutral",
          evidence_ids: [],
        },
      ],
    };

    const result = checkDraft(draft, SAMPLE_EVIDENCE, ALLOWED_NAMES);
    assert.equal(result.ok, false);
    assert.ok(result.flags.some((f) => f.type === "unsupported entity"));
  });

  it("8. flags edited free text containing an unsupported entity or number", () => {
    const editedBody = [
      "Hi Karan,",
      "",
      "I study at IIT Bombay and work with Python.",
      "",
      "I worked at Google for 3 years building microservices.",
      "",
      "Thanks,\nDemo Student",
    ].join("\n");

    const result = checkDraft(editedBody, SAMPLE_EVIDENCE, ALLOWED_NAMES);
    assert.equal(result.ok, false);
    assert.ok(
      result.flags.some(
        (f) => f.sentence_index === 2 && f.type === "unsupported entity" && f.detail.includes("Google")
      )
    );
    assert.ok(
      result.flags.some(
        (f) => f.sentence_index === 2 && f.type === "unsupported number" && f.detail.includes("3")
      )
    );
  });

  it("(a) flags 'I worked at Google' on Karan Vaidya's profile where Google exists only in founder evidence", () => {
    const demo = seedDemoUser();
    const karan = db
      .select({ id: founders.id, name: founders.name })
      .from(founders)
      .where(eq(founders.name, "Karan Vaidya"))
      .limit(1)
      .all()[0];
    assert.ok(karan, "Expected Karan Vaidya in DB");

    const ctx = buildEvidence(demo.user.id, karan.id);
    const body = [
      "Hi Karan,",
      "",
      "I worked at Google.",
      "",
      "Thanks,\nDemo Student",
    ].join("\n");

    const result = checkDraft(body, ctx.items, ctx.allowedNames, {
      founderName: ctx.founder.name,
      userName: ctx.user.name,
      startupName: ctx.startup.name,
    });
    assert.equal(result.ok, false);
    assert.ok(
      result.flags.some(
        (f) =>
          f.type === "claim attributed to wrong person" &&
          f.detail.includes("Google")
      ),
      `Expected claim attribution flag for Google, got: ${JSON.stringify(result.flags)}`
    );
  });

  it("(b) flags 'Hi Demo Student' greeting that addresses the sender instead of founder", () => {
    const draft: StructuredDraft = {
      subject: "Quick note about Composio",
      sentences: [
        { text: "Hi Demo Student,", kind: "neutral", evidence_ids: [] },
        { text: "I study at IIT Bombay.", kind: "claim", evidence_ids: ["u:1"] },
      ],
    };

    const result = checkDraft(draft, SAMPLE_EVIDENCE, ALLOWED_NAMES, {
      founderName: "Karan Vaidya",
      userName: "Demo Student",
      startupName: "Composio",
    });
    assert.equal(result.ok, false);
    assert.ok(
      result.flags.some(
        (f) =>
          f.sentence_index === 0 &&
          f.type === "greeting does not address the founder"
      )
    );
  });

  it("(c) flags 'Scapia has a strong background in fintech from Flipkart' citing a shared Flipkart pair", () => {
    const scapiaEvidence: EvidenceRef[] = [
      { id: "u:1", side: "user", kind: "company", text: "Flipkart" },
      { id: "u:2", side: "user", kind: "interest", text: "fintech" },
      { id: "f:58:past_company:0", side: "founder", kind: "past_company", text: "Flipkart" },
      { id: "s:32:sector", side: "startup", kind: "sector", text: "Fintech / Travel" },
    ];
    const draft: StructuredDraft = {
      subject: "Quick note about Scapia",
      sentences: [
        { text: "Hi Anil,", kind: "neutral", evidence_ids: [] },
        {
          text: "Scapia has a strong background in fintech from Flipkart.",
          kind: "claim",
          evidence_ids: ["u:1", "f:58:past_company:0", "u:2", "s:32:sector"],
        },
      ],
    };

    const result = checkDraft(
      draft,
      scapiaEvidence,
      ["Demo Student", "Anil Goteti", "Anil", "Scapia"],
      {
        founderName: "Anil Goteti",
        userName: "Demo Student",
        startupName: "Scapia",
      }
    );
    assert.equal(result.ok, false);
    assert.ok(
      result.flags.some(
        (f) =>
          f.sentence_index === 1 &&
          f.type === "claim attributed to wrong person"
      ),
      `Expected shared-pair attribution flag, got: ${JSON.stringify(result.flags)}`
    );
  });

  it("(d) allows a correct first-person sentence citing user evidence only", () => {
    const draft: StructuredDraft = {
      subject: "Quick note about Composio",
      sentences: [
        { text: "Hi Karan,", kind: "neutral", evidence_ids: [] },
        {
          text: "I am studying at IIT Bombay and work with Python.",
          kind: "claim",
          evidence_ids: ["u:1", "u:3"],
        },
        {
          text: "Thanks,\nDemo Student",
          kind: "neutral",
          evidence_ids: [],
        },
      ],
    };

    const result = checkDraft(draft, SAMPLE_EVIDENCE, ALLOWED_NAMES, {
      founderName: "Karan Vaidya",
      userName: "Demo Student",
      startupName: "Composio",
    });
    assert.equal(result.ok, true);
    assert.deepEqual(result.flags, []);
  });
});

describe("template drafts against every founder", () => {
  it("(e) passes the hardened guard for demo user against every seeded founder and tone, and (f) omits false 'aligns' claims when noDirectOverlap", () => {
    const demo = seedDemoUser();
    const allFounders = db
      .select({ id: founders.id, name: founders.name })
      .from(founders)
      .all();

    assert.equal(allFounders.length, 18, "Expected all 18 seeded founders in DB");

    let lowOverlapCount = 0;
    for (const founder of allFounders) {
      const context = buildEvidence(demo.user.id, founder.id);
      if (context.noDirectOverlap) {
        lowOverlapCount += 1;
      }

      for (const tone of DRAFT_TONES) {
        const draft = buildTemplateDraft(context, tone);
        const check = checkDraft(draft, context.items, context.allowedNames, {
          founderName: context.founder.name,
          userName: context.user.name,
          startupName: context.startup.name,
        });
        assert.equal(
          check.ok,
          true,
          `Template failed hardened guard for ${founder.name} (${tone}): ${JSON.stringify(check.flags)}`
        );

        const fullBody = formatDraftBody(draft.sentences);
        const wordCount = fullBody.trim().split(/\s+/).filter(Boolean).length;
        assert.ok(
          wordCount >= 60 && wordCount <= 110,
          `Expected 60-110 words for ${founder.name} (${tone}), got ${wordCount}:\n${fullBody}`
        );

        if (context.noDirectOverlap) {
          assert.ok(
            !/\baligns?\b/i.test(fullBody),
            `No-overlap template for ${founder.name} (${tone}) must not claim alignment: ${fullBody}`
          );
        }
      }
    }
    assert.ok(lowOverlapCount > 0, "Expected at least one no-direct-overlap founder");
  });
});

describe("lib/send.ts recipient lock and guard enforcement", () => {
  it("ignores any caller/founder recipient and strictly sends only to TEST_RECIPIENT", async () => {
    const demo = seedDemoUser();
    const firstFounder = db
      .select({ id: founders.id, name: founders.name, email: founders.email })
      .from(founders)
      .limit(1)
      .all()[0];
    assert.ok(firstFounder, "Expected at least one seeded founder");

    const context = buildEvidence(demo.user.id, firstFounder.id);
    const validDraft = buildTemplateDraft(context, "short");

    const prevRecipient = process.env.TEST_RECIPIENT;
    const prevMode = process.env.SMTP_MODE;
    const tmpOutbox = fs.mkdtempSync(path.join(os.tmpdir(), "outreachos-outbox-"));
    let createdDraftId: number | null = null;

    try {
      process.env.TEST_RECIPIENT = "locked-student@example.edu";
      process.env.SMTP_MODE = "dryrun";

      const result = await sendTestDraft(
        {
          userId: demo.user.id,
          founderId: firstFounder.id,
          subject: validDraft.subject,
          body: validDraft.sentences.map((s) => s.text).join("\n\n"),
          to: "attacker-override@founder.com",
          recipient: "real-founder@startup.com",
          email: firstFounder.email ?? "founder@startup.com",
        },
        { outboxDir: tmpOutbox }
      );

      createdDraftId = result.draftId;
      assert.equal(result.ok, true);
      assert.equal(result.mode, "dryrun");
      assert.equal(result.recipient, "locked-student@example.edu");
      assert.equal(
        result.prefixedSubject,
        `[TEST to ${firstFounder.name}] ${validDraft.subject}`
      );

      const emlFiles = fs.readdirSync(tmpOutbox);
      assert.equal(emlFiles.length, 1);
      const emlRaw = fs.readFileSync(path.join(tmpOutbox, emlFiles[0]), "utf8");
      assert.ok(emlRaw.includes("To: locked-student@example.edu"));
      assert.ok(!emlRaw.includes("attacker-override@founder.com"));
      assert.ok(!emlRaw.includes("real-founder@startup.com"));
      if (firstFounder.email) {
        assert.ok(!emlRaw.includes(firstFounder.email));
      }
    } finally {
      if (createdDraftId !== null) {
        db.delete(drafts).where(eq(drafts.id, createdDraftId)).run();
      }
      fs.rmSync(tmpOutbox, { recursive: true, force: true });
      if (prevRecipient === undefined) delete process.env.TEST_RECIPIENT;
      else process.env.TEST_RECIPIENT = prevRecipient;
      if (prevMode === undefined) delete process.env.SMTP_MODE;
      else process.env.SMTP_MODE = prevMode;
    }
  });

  it("refuses to send when TEST_RECIPIENT is unset", async () => {
    const demo = seedDemoUser();
    const firstFounder = db.select({ id: founders.id }).from(founders).limit(1).all()[0];
    assert.ok(firstFounder);

    const prevRecipient = process.env.TEST_RECIPIENT;
    try {
      delete process.env.TEST_RECIPIENT;
      await assert.rejects(
        () =>
          sendTestDraft({
            userId: demo.user.id,
            founderId: firstFounder.id,
            subject: "Hello",
            body: "Hi there.",
          }),
        (err: unknown) => err instanceof SendError && err.status === 400
      );
    } finally {
      if (prevRecipient === undefined) delete process.env.TEST_RECIPIENT;
      else process.env.TEST_RECIPIENT = prevRecipient;
    }
  });

  it("blocks flagged drafts unless sendAnyway=true is explicitly passed", async () => {
    const demo = seedDemoUser();
    const firstFounder = db.select({ id: founders.id }).from(founders).limit(1).all()[0];
    assert.ok(firstFounder);

    const prevRecipient = process.env.TEST_RECIPIENT;
    const prevMode = process.env.SMTP_MODE;
    const tmpOutbox = fs.mkdtempSync(path.join(os.tmpdir(), "outreachos-outbox-block-"));
    let createdDraftId: number | null = null;

    try {
      process.env.TEST_RECIPIENT = "locked-student@example.edu";
      process.env.SMTP_MODE = "dryrun";

      await assert.rejects(
        () =>
          sendTestDraft(
            {
              userId: demo.user.id,
              founderId: firstFounder.id,
              subject: "Note",
              body: "I worked at Google for 3 years.",
              sendAnyway: false,
            },
            { outboxDir: tmpOutbox }
          ),
        (err: unknown) => err instanceof SendError && err.status === 422 && err.flags.length > 0
      );

      const allowedOverride = await sendTestDraft(
        {
          userId: demo.user.id,
          founderId: firstFounder.id,
          subject: "Note",
          body: "I worked at Google for 3 years.",
          sendAnyway: true,
        },
        { outboxDir: tmpOutbox }
      );
      createdDraftId = allowedOverride.draftId;
      assert.equal(allowedOverride.ok, true);
    } finally {
      if (createdDraftId !== null) {
        db.delete(drafts).where(eq(drafts.id, createdDraftId)).run();
      }
      fs.rmSync(tmpOutbox, { recursive: true, force: true });
      if (prevRecipient === undefined) delete process.env.TEST_RECIPIENT;
      else process.env.TEST_RECIPIENT = prevRecipient;
      if (prevMode === undefined) delete process.env.SMTP_MODE;
      else process.env.SMTP_MODE = prevMode;
    }
  });
});
