import type { OutreachStatus } from "../db/schema.ts";

export const FOLLOWUP_DELAY_DAYS = 5;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type TrackerColumnKey =
  | "drafted"
  | "sent_test"
  | "replied"
  | "followup"
  | "closed";

export interface OutreachTimingLike {
  status: OutreachStatus;
  sentAt: string | null;
  followupDueAt: string | null;
}

export function computeFollowupDueAt(
  sentAtIso: string,
  delayDays: number = FOLLOWUP_DELAY_DAYS
): string {
  const baseMs = Date.parse(sentAtIso);
  const safeBaseMs = Number.isFinite(baseMs) ? baseMs : Date.now();
  return new Date(safeBaseMs + delayDays * MS_PER_DAY).toISOString();
}

export function isFollowupOverdue(
  row: OutreachTimingLike,
  now: Date = new Date()
): boolean {
  if (row.status !== "sent_test" && row.status !== "followup") {
    return false;
  }
  if (!row.followupDueAt) return false;
  const dueMs = Date.parse(row.followupDueAt);
  if (!Number.isFinite(dueMs)) return false;
  return dueMs <= now.getTime();
}

export function isFollowupDue(
  row: OutreachTimingLike,
  now: Date = new Date()
): boolean {
  if (row.status === "followup") return true;
  if (row.status === "sent_test") {
    return isFollowupOverdue(row, now);
  }
  return false;
}

export function getTrackerColumn(
  row: OutreachTimingLike,
  now: Date = new Date()
): TrackerColumnKey {
  if (row.status === "sent_test" && isFollowupOverdue(row, now)) {
    return "followup";
  }
  return row.status;
}

export function applyOutreachStatusTransition(
  current: {
    status: OutreachStatus;
    sentAt: string | null;
    followupDueAt: string | null;
  },
  nextStatus: OutreachStatus,
  now: Date = new Date()
): {
  status: OutreachStatus;
  sentAt: string | null;
  followupDueAt: string | null;
  updatedAt: string;
} {
  const nowIso = now.toISOString();
  let sentAt = current.sentAt;
  let followupDueAt = current.followupDueAt;

  if (nextStatus === "sent_test") {
    if (!sentAt) {
      sentAt = nowIso;
    }
    if (!followupDueAt) {
      followupDueAt = computeFollowupDueAt(sentAt);
    }
  } else if (nextStatus === "replied") {
    followupDueAt = null;
  }

  return {
    status: nextStatus,
    sentAt,
    followupDueAt,
    updatedAt: nowIso,
  };
}

export interface TrackerStatsSummary {
  contacted: number;
  replied: number;
  replyRateLabel: string;
  followupsDue: number;
}

export function computeTrackerStats(
  rows: OutreachTimingLike[],
  now: Date = new Date()
): TrackerStatsSummary {
  let contacted = 0;
  let replied = 0;
  let followupsDue = 0;

  for (const row of rows) {
    if (row.status !== "drafted") {
      contacted += 1;
    }
    if (row.status === "replied") {
      replied += 1;
    }
    if (isFollowupDue(row, now)) {
      followupsDue += 1;
    }
  }

  const replyRateLabel =
    contacted === 0 ? "n/a" : `${Math.round((replied / contacted) * 100)}%`;

  return {
    contacted,
    replied,
    replyRateLabel,
    followupsDue,
  };
}
