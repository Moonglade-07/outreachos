import { and, desc, eq } from "drizzle-orm";
import { db } from "../db/index.ts";
import {
  drafts,
  founders,
  matches,
  outreach,
  OUTREACH_STATUSES,
  startups,
  type OutreachStatus,
} from "../db/schema.ts";
import {
  applyOutreachStatusTransition,
  computeTrackerStats,
  type TrackerStatsSummary,
} from "./tracker-utils.ts";

export interface TrackerRowItem {
  id: number;
  userId: number;
  founderId: number;
  draftId: number;
  status: OutreachStatus;
  notes: string | null;
  sentAt: string | null;
  followupDueAt: string | null;
  isDemo: boolean;
  updatedAt: string;
  founderName: string;
  founderRole: string | null;
  startupId: number;
  startupName: string;
  startupSector: string | null;
  startupCity: string | null;
  draftSubject: string;
  draftBody: string;
  matchScore: number | null;
}

export interface TrackerBoardPayload {
  items: TrackerRowItem[];
  stats: TrackerStatsSummary;
  hasSession: boolean;
}

const TRACKER_ROW_SELECT = {
  id: outreach.id,
  userId: outreach.userId,
  founderId: outreach.founderId,
  draftId: outreach.draftId,
  status: outreach.status,
  notes: outreach.notes,
  sentAt: outreach.sentAt,
  followupDueAt: outreach.followupDueAt,
  isDemo: outreach.isDemo,
  updatedAt: outreach.updatedAt,
  founderName: founders.name,
  founderRole: founders.role,
  startupId: startups.id,
  startupName: startups.name,
  startupSector: startups.sector,
  startupCity: startups.city,
  draftSubject: drafts.subject,
  draftBody: drafts.body,
  matchScore: matches.score,
};

/**
 * Loads all outreach rows for a user in a single joined SQLite query (no N+1).
 */
export function getTrackerRows(userId: number): TrackerRowItem[] {
  return db
    .select(TRACKER_ROW_SELECT)
    .from(outreach)
    .innerJoin(founders, eq(outreach.founderId, founders.id))
    .innerJoin(startups, eq(founders.startupId, startups.id))
    .innerJoin(drafts, eq(outreach.draftId, drafts.id))
    .leftJoin(
      matches,
      and(
        eq(matches.founderId, outreach.founderId),
        eq(matches.userId, userId)
      )
    )
    .where(eq(outreach.userId, userId))
    .orderBy(desc(outreach.updatedAt), desc(outreach.id))
    .all();
}

export function getTrackerBoardPayload(
  userId: number | null
): TrackerBoardPayload {
  if (!userId) {
    return {
      items: [],
      stats: computeTrackerStats([]),
      hasSession: false,
    };
  }
  const items = getTrackerRows(userId);
  return {
    items,
    stats: computeTrackerStats(items),
    hasSession: true,
  };
}

export function updateOutreachEntry(
  userId: number,
  input: {
    id: number;
    status?: OutreachStatus;
    notes?: string | null;
  },
  now: Date = new Date()
): TrackerRowItem | null {
  const existing = db
    .select({
      id: outreach.id,
      status: outreach.status,
      notes: outreach.notes,
      sentAt: outreach.sentAt,
      followupDueAt: outreach.followupDueAt,
    })
    .from(outreach)
    .where(and(eq(outreach.id, input.id), eq(outreach.userId, userId)))
    .limit(1)
    .all()[0];

  if (!existing) {
    return null;
  }

  const nextStatus = input.status ?? existing.status;
  const transitioned =
    input.status !== undefined && input.status !== existing.status
      ? applyOutreachStatusTransition(
          {
            status: existing.status,
            sentAt: existing.sentAt,
            followupDueAt: existing.followupDueAt,
          },
          nextStatus,
          now
        )
      : {
          status: existing.status,
          sentAt: existing.sentAt,
          followupDueAt: existing.followupDueAt,
          updatedAt: now.toISOString(),
        };

  const nextNotes =
    input.notes !== undefined
      ? input.notes === null
        ? null
        : input.notes.trim() || null
      : existing.notes;

  db.update(outreach)
    .set({
      status: transitioned.status,
      sentAt: transitioned.sentAt,
      followupDueAt: transitioned.followupDueAt,
      notes: nextNotes,
      updatedAt: transitioned.updatedAt,
    })
    .where(and(eq(outreach.id, input.id), eq(outreach.userId, userId)))
    .run();

  const updated = db
    .select(TRACKER_ROW_SELECT)
    .from(outreach)
    .innerJoin(founders, eq(outreach.founderId, founders.id))
    .innerJoin(startups, eq(founders.startupId, startups.id))
    .innerJoin(drafts, eq(outreach.draftId, drafts.id))
    .leftJoin(
      matches,
      and(
        eq(matches.founderId, outreach.founderId),
        eq(matches.userId, userId)
      )
    )
    .where(and(eq(outreach.id, input.id), eq(outreach.userId, userId)))
    .limit(1)
    .all()[0];

  return updated ?? null;
}

export { OUTREACH_STATUSES };
