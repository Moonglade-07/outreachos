import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "../db/index.ts";
import {
  drafts,
  founders,
  matches,
  outreach,
  startups,
  users,
  type DraftStoredPayload,
  type OutreachStatus,
} from "../db/schema.ts";
import { checkDraft } from "./claim-guard.ts";
import { buildTemplateDraft } from "./draft.ts";
import { formatDraftBody } from "./draft-types.ts";
import { buildAllowedNames, buildEvidence } from "./evidence.ts";
import { computeFollowupDueAt } from "./tracker-utils.ts";

interface DemoTemplateRow {
  status: OutreachStatus;
  sentDaysAgo: number | null;
  followupDaysOffset: number | null;
  updatedDaysAgo: number;
  notes: string;
}

const DEMO_ACTIVITY_SPECS: DemoTemplateRow[] = [
  {
    status: "drafted",
    sentDaysAgo: null,
    followupDaysOffset: null,
    updatedDaysAgo: 1,
    notes: "Review personalized evidence sentences before sending to your test address.",
  },
  {
    status: "sent_test",
    sentDaysAgo: 2,
    followupDaysOffset: null, // Uses computed sentAt + 5 days (+3 days from now, not overdue)
    updatedDaysAgo: 2,
    notes: "Initial test email sent 2 days ago to your own test address.",
  },
  {
    status: "sent_test",
    sentDaysAgo: 8,
    followupDaysOffset: null, // Computed sentAt + 5 days = 3 days ago -> Overdue!
    updatedDaysAgo: 8,
    notes: "Sent test note 8 days ago; 5-day follow-up window passed.",
  },
  {
    status: "followup",
    sentDaysAgo: 5,
    followupDaysOffset: 1, // Future custom reminder -> sits in Follow-up due without double Overdue
    updatedDaysAgo: 1,
    notes: "Scheduled for a polite 1-week follow-up nudge.",
  },
  {
    status: "replied",
    sentDaysAgo: 6,
    followupDaysOffset: null,
    updatedDaysAgo: 1,
    notes: "Logged manual reply: shared summer engineering project details.",
  },
  {
    status: "closed",
    sentDaysAgo: 12,
    followupDaysOffset: null,
    updatedDaysAgo: 4,
    notes: "Closed after summer internship batch was filled.",
  },
];

function shiftDaysIso(base: Date, deltaDays: number): string {
  return new Date(base.getTime() + deltaDays * 86_400_000).toISOString();
}

export interface SeedDemoOutreachResult {
  insertedCount: number;
  founderIds: number[];
}

/**
 * Inserts 6 sample outreach rows (and matching template drafts) tagged with is_demo = true
 * across statuses, including one overdue 5-day follow-up item. Idempotent for demo rows.
 */
export function seedDemoOutreachActivity(
  userId: number,
  now: Date = new Date()
): SeedDemoOutreachResult {
  const userRow = db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
    .all()[0];

  if (!userRow) {
    throw new Error(`Cannot seed demo activity: user #${userId} does not exist.`);
  }

  const matchedFounders = db
    .select({
      id: founders.id,
      name: founders.name,
      startupName: startups.name,
    })
    .from(matches)
    .innerJoin(founders, eq(matches.founderId, founders.id))
    .innerJoin(startups, eq(founders.startupId, startups.id))
    .where(eq(matches.userId, userId))
    .orderBy(desc(matches.score), asc(founders.id))
    .limit(DEMO_ACTIVITY_SPECS.length)
    .all();

  const seenFounderIds = new Set(matchedFounders.map((f) => f.id));
  const selectedFounders = [...matchedFounders];

  if (selectedFounders.length < DEMO_ACTIVITY_SPECS.length) {
    const fallbackFounders = db
      .select({
        id: founders.id,
        name: founders.name,
        startupName: startups.name,
      })
      .from(founders)
      .innerJoin(startups, eq(founders.startupId, startups.id))
      .orderBy(asc(founders.id))
      .all();

    for (const row of fallbackFounders) {
      if (!seenFounderIds.has(row.id)) {
        seenFounderIds.add(row.id);
        selectedFounders.push(row);
      }
      if (selectedFounders.length >= DEMO_ACTIVITY_SPECS.length) {
        break;
      }
    }
  }

  if (selectedFounders.length === 0) {
    return { insertedCount: 0, founderIds: [] };
  }

  const prepared = DEMO_ACTIVITY_SPECS.slice(0, selectedFounders.length).map(
    (spec, idx) => {
      const founder = selectedFounders[idx]!;
      const evidence = buildEvidence(userId, founder.id);
      const draftStruct = buildTemplateDraft(evidence, "casual", userRow.name);
      const allowedNames = buildAllowedNames(
        userRow.name,
        founder.name,
        founder.startupName
      );
      const guard = checkDraft(draftStruct, evidence.items, allowedNames, {
        founderName: founder.name,
        userName: userRow.name,
        startupName: founder.startupName,
      });
      const body = formatDraftBody(draftStruct.sentences);
      const payload: DraftStoredPayload = {
        version: 2,
        tone: "casual",
        method: "template",
        durationMs: 1,
        noDirectOverlap: evidence.noDirectOverlap,
        sentences: draftStruct.sentences,
        evidenceUsed: evidence.selectedItems,
        flags: guard.flags,
        fallbackReason: null,
        isFollowup: false,
      };

      const sentAt =
        spec.sentDaysAgo !== null ? shiftDaysIso(now, -spec.sentDaysAgo) : null;
      const followupDueAt =
        spec.status === "replied" || spec.status === "closed" || spec.status === "drafted"
          ? null
          : spec.followupDaysOffset !== null
            ? shiftDaysIso(now, spec.followupDaysOffset)
            : sentAt
              ? computeFollowupDueAt(sentAt)
              : null;

      return {
        founderId: founder.id,
        subject: draftStruct.subject,
        body,
        payload,
        draftStatus: spec.status === "drafted" ? "draft" : "sent_test",
        status: spec.status,
        notes: spec.notes,
        sentAt,
        followupDueAt,
        updatedAt: shiftDaysIso(now, -spec.updatedDaysAgo),
      };
    }
  );

  const insertedFounderIds: number[] = [];

  db.transaction((tx) => {
    // Replace only previous demo rows so existing real outreach stays intact and action is idempotent.
    tx.delete(outreach)
      .where(and(eq(outreach.userId, userId), eq(outreach.isDemo, true)))
      .run();

    for (const item of prepared) {
      const savedDraft = tx
        .insert(drafts)
        .values({
          userId,
          founderId: item.founderId,
          subject: item.subject,
          body: item.body,
          evidence: item.payload,
          status: item.draftStatus,
        })
        .returning({ id: drafts.id })
        .all()[0];

      if (!savedDraft) {
        throw new Error("Failed to insert demo draft row.");
      }

      tx.insert(outreach)
        .values({
          userId,
          founderId: item.founderId,
          draftId: savedDraft.id,
          status: item.status,
          notes: item.notes,
          sentAt: item.sentAt,
          followupDueAt: item.followupDueAt,
          isDemo: true,
          updatedAt: item.updatedAt,
        })
        .run();

      insertedFounderIds.push(item.founderId);
    }
  });

  return {
    insertedCount: insertedFounderIds.length,
    founderIds: insertedFounderIds,
  };
}
