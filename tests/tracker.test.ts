import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import { db, sqlite } from "../db/index.ts";
import { drafts, facts, founders, outreach, users } from "../db/schema.ts";
import { checkDraft } from "../lib/claim-guard.ts";
import {
  buildFollowupTemplateDraft,
  generateDraft,
  restrictEvidenceBundle,
} from "../lib/draft.ts";
import { DRAFT_TONES, formatDraftBody } from "../lib/draft-types.ts";
import { buildEvidence } from "../lib/evidence.ts";
import { seedDemoOutreachActivity } from "../lib/tracker-demo.ts";
import {
  FOLLOWUP_DELAY_DAYS,
  applyOutreachStatusTransition,
  computeFollowupDueAt,
  computeTrackerStats,
  getTrackerColumn,
  isFollowupDue,
  isFollowupOverdue,
} from "../lib/tracker-utils.ts";
import { seedDemoUser } from "../scripts/seed-demo-user.ts";

const CREATED_TEMP_USER_IDS: number[] = [];

function createTempUser(label: string) {
  const uniqueEmail = `test-${label}-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}@outreachos.local`;
  const user = db
    .insert(users)
    .values({
      name: "Test Student",
      email: uniqueEmail,
      college: "IIT Bombay",
      graduationYear: 2026,
      createdAt: new Date().toISOString(),
    })
    .returning({ id: users.id, name: users.name })
    .all()[0];
  assert.ok(user, "Expected temp user creation to succeed");
  CREATED_TEMP_USER_IDS.push(user.id);
  return user;
}

after(() => {
  for (const id of CREATED_TEMP_USER_IDS) {
    db.delete(users).where(eq(users.id, id)).run();
  }
  sqlite.close();
});

describe("tracker status transitions and follow-up due computation", () => {
  it("sets sentAt and +5 day followupDueAt when transitioning drafted -> sent_test, and clears followupDueAt on replied", () => {
    const t0 = new Date("2026-12-01T10:00:00.000Z");
    const sent = applyOutreachStatusTransition(
      { status: "drafted", sentAt: null, followupDueAt: null },
      "sent_test",
      t0
    );

    assert.equal(sent.status, "sent_test");
    assert.equal(sent.sentAt, t0.toISOString());
    assert.equal(
      sent.followupDueAt,
      new Date(t0.getTime() + FOLLOWUP_DELAY_DAYS * 86_400_000).toISOString()
    );

    const tLater = new Date("2026-12-04T10:00:00.000Z");
    const preserved = applyOutreachStatusTransition(
      {
        status: "followup",
        sentAt: sent.sentAt,
        followupDueAt: sent.followupDueAt,
      },
      "sent_test",
      tLater
    );
    assert.equal(preserved.sentAt, sent.sentAt);
    assert.equal(preserved.followupDueAt, sent.followupDueAt);

    const replied = applyOutreachStatusTransition(
      {
        status: "sent_test",
        sentAt: sent.sentAt,
        followupDueAt: sent.followupDueAt,
      },
      "replied",
      tLater
    );
    assert.equal(replied.status, "replied");
    assert.equal(replied.sentAt, sent.sentAt);
    assert.equal(replied.followupDueAt, null);
  });

  it("moves sent_test automatically into Follow-up due once followupDueAt <= now", () => {
    const sentIso = "2026-12-01T00:00:00.000Z";
    const dueIso = computeFollowupDueAt(sentIso);
    const row = {
      status: "sent_test" as const,
      sentAt: sentIso,
      followupDueAt: dueIso,
    };

    const day3 = new Date("2026-12-04T12:00:00.000Z");
    assert.equal(isFollowupOverdue(row, day3), false);
    assert.equal(isFollowupDue(row, day3), false);
    assert.equal(getTrackerColumn(row, day3), "sent_test");

    const day5 = new Date("2026-12-06T00:00:00.000Z");
    assert.equal(isFollowupOverdue(row, day5), true);
    assert.equal(isFollowupDue(row, day5), true);
    assert.equal(getTrackerColumn(row, day5), "followup");

    const repliedRow = {
      status: "replied" as const,
      sentAt: sentIso,
      followupDueAt: dueIso,
    };
    assert.equal(isFollowupOverdue(repliedRow, day5), false);
    assert.equal(isFollowupDue(repliedRow, day5), false);
    assert.equal(getTrackerColumn(repliedRow, day5), "replied");
  });

  it("computes reply rate as 'n/a' when contacted is 0 and formats percentage otherwise", () => {
    const now = new Date("2026-12-06T12:00:00.000Z");

    const zeroContact = computeTrackerStats(
      [{ status: "drafted", sentAt: null, followupDueAt: null }],
      now
    );
    assert.deepEqual(zeroContact, {
      contacted: 0,
      replied: 0,
      replyRateLabel: "n/a",
      followupsDue: 0,
    });

    const mixed = computeTrackerStats(
      [
        { status: "drafted", sentAt: null, followupDueAt: null },
        {
          status: "sent_test",
          sentAt: "2026-12-05T00:00:00.000Z",
          followupDueAt: "2026-12-10T00:00:00.000Z",
        },
        {
          status: "sent_test",
          sentAt: "2026-11-28T00:00:00.000Z",
          followupDueAt: "2026-12-03T00:00:00.000Z",
        },
        {
          status: "followup",
          sentAt: "2026-12-01T00:00:00.000Z",
          followupDueAt: "2026-12-07T00:00:00.000Z",
        },
        { status: "replied", sentAt: "2026-12-01T00:00:00.000Z", followupDueAt: null },
        { status: "closed", sentAt: "2026-11-25T00:00:00.000Z", followupDueAt: null },
      ],
      now
    );
    assert.deepEqual(mixed, {
      contacted: 5,
      replied: 1,
      replyRateLabel: "20%",
      followupsDue: 2,
    });
  });
});

describe("follow-up drafting and evidence scoping", () => {
  it("restricts follow-up evidence strictly to the original draft and passes claim guard", () => {
    const demo = seedDemoUser();
    const allFounders = db
      .select({ id: founders.id, name: founders.name })
      .from(founders)
      .all();
    assert.ok(allFounders.length > 0);

    for (const founder of allFounders) {
      const fullContext = buildEvidence(demo.user.id, founder.id);
      const restricted = restrictEvidenceBundle(
        fullContext,
        fullContext.selectedItems.slice(0, 2)
      );
      const allowedIds = new Set(restricted.selectedItems.map((i) => i.id));

      for (const tone of DRAFT_TONES) {
        const followupDraft = buildFollowupTemplateDraft(
          restricted,
          tone,
          demo.user.name,
          `Quick note about ${fullContext.startup.name}`
        );

        assert.ok(followupDraft.subject.startsWith("Re: "));
        for (const sentence of followupDraft.sentences) {
          for (const id of sentence.evidence_ids) {
            assert.ok(
              allowedIds.has(id),
              `Follow-up cited non-original evidence ${id}`
            );
          }
        }

        const body = formatDraftBody(followupDraft.sentences);
        assert.match(body, /about a week ago/i);
        assert.doesNotMatch(body, /\b(?:you\s+read|you\s+opened|saw\s+you)\b/i);

        const check = checkDraft(followupDraft, restricted.items, restricted.allowedNames, {
          founderName: restricted.founder.name,
          userName: demo.user.name,
          startupName: restricted.startup.name,
        });
        assert.equal(
          check.ok,
          true,
          `Follow-up failed guard for ${founder.name} (${tone}): ${JSON.stringify(check.flags)}`
        );
      }
    }
  });

  it("preserves sent_test status and excludes later profile facts when generating a follow-up", async () => {
    const tempUser = createTempUser("followup-preserve");
    const firstFounder = db
      .select({ id: founders.id })
      .from(founders)
      .limit(1)
      .all()[0];
    assert.ok(firstFounder);

    db.insert(facts)
      .values({
        userId: tempUser.id,
        type: "education",
        value: "IIT Bombay",
        sourceSnippet: "B.Tech, IIT Bombay",
      })
      .run();

    const initial = await generateDraft({
      userId: tempUser.id,
      founderId: firstFounder.id,
      tone: "casual",
      mode: "template",
      userName: tempUser.name,
    });
    const originalIds = new Set(initial.evidence_used.map((e) => e.id));

    // Mark the outreach row as already sent_test
    const sentIso = "2026-12-01T00:00:00.000Z";
    db.update(outreach)
      .set({
        status: "sent_test",
        sentAt: sentIso,
        followupDueAt: computeFollowupDueAt(sentIso),
      })
      .where(
        and(
          eq(outreach.userId, tempUser.id),
          eq(outreach.founderId, firstFounder.id)
        )
      )
      .run();

    // Add a brand-new user fact AFTER initial draft was written
    const extraFact = db
      .insert(facts)
      .values({
        userId: tempUser.id,
        type: "company",
        value: "Stripe",
        sourceSnippet: "Interned at Stripe",
      })
      .returning({ id: facts.id })
      .all()[0];
    assert.ok(extraFact);

    const followup = await generateDraft({
      userId: tempUser.id,
      founderId: firstFounder.id,
      tone: "casual",
      mode: "template",
      followup: true,
      userName: tempUser.name,
    });

    assert.equal(followup.isFollowup, true);
    assert.deepEqual(followup.flags, []);
    assert.ok(
      !followup.evidence_used.some((e) => e.id === `u:${extraFact.id}`),
      "Follow-up must not cite facts added after the original draft"
    );
    for (const item of followup.evidence_used) {
      assert.ok(originalIds.has(item.id));
    }

    const updatedOutreach = db
      .select({ status: outreach.status, draftId: outreach.draftId })
      .from(outreach)
      .where(
        and(
          eq(outreach.userId, tempUser.id),
          eq(outreach.founderId, firstFounder.id)
        )
      )
      .limit(1)
      .all()[0];

    assert.ok(updatedOutreach);
    assert.equal(updatedOutreach.status, "sent_test");
    assert.equal(updatedOutreach.draftId, followup.draftId);
  });
});

describe("seedDemoOutreachActivity", () => {
  it("inserts 6 is_demo=true rows idempotently across statuses with exactly 1 overdue follow-up", () => {
    const tempUser = createTempUser("demo-activity");
    db.insert(facts)
      .values([
        {
          userId: tempUser.id,
          type: "education",
          value: "IIT Bombay",
          sourceSnippet: "IIT Bombay",
        },
        {
          userId: tempUser.id,
          type: "skill",
          value: "Python",
          sourceSnippet: "Python",
        },
      ])
      .run();

    const now = new Date("2026-12-06T12:00:00.000Z");
    const firstRun = seedDemoOutreachActivity(tempUser.id, now);
    assert.equal(firstRun.insertedCount, 6);

    const secondRun = seedDemoOutreachActivity(tempUser.id, now);
    assert.equal(secondRun.insertedCount, 6);

    const rows = db
      .select({
        status: outreach.status,
        sentAt: outreach.sentAt,
        followupDueAt: outreach.followupDueAt,
        isDemo: outreach.isDemo,
        draftId: outreach.draftId,
      })
      .from(outreach)
      .where(eq(outreach.userId, tempUser.id))
      .all();

    assert.equal(rows.length, 6);
    assert.ok(rows.every((r) => r.isDemo === true));

    const overdueCount = rows.filter((r) => isFollowupOverdue(r, now)).length;
    assert.equal(overdueCount, 1);

    const statuses = new Set(rows.map((r) => r.status));
    const expectedStatuses = [
      "drafted",
      "sent_test",
      "followup",
      "replied",
      "closed",
    ] as const;
    for (const expected of expectedStatuses) {
      assert.ok(statuses.has(expected), `Expected demo status ${expected}`);
    }

    const demoDraftCount = db
      .select({ id: drafts.id })
      .from(drafts)
      .where(eq(drafts.userId, tempUser.id))
      .all().length;
    assert.ok(demoDraftCount >= 6);
  });
});
