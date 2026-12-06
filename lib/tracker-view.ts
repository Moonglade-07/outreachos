import type { OutreachStatus } from "@/db/schema";
import type { TrackerColumnKey } from "@/lib/tracker-utils";

export const TRACKER_COLUMNS: Array<{ key: TrackerColumnKey; label: string }> = [
  { key: "drafted", label: "Drafted" },
  { key: "sent_test", label: "Sent (test)" },
  { key: "replied", label: "Replied" },
  { key: "followup", label: "Follow-up due" },
  { key: "closed", label: "Closed" },
];

export const TRACKER_STATUS_OPTIONS: Array<{
  value: OutreachStatus;
  label: string;
}> = [
  { value: "drafted", label: "Drafted" },
  { value: "sent_test", label: "Sent (test)" },
  { value: "replied", label: "Replied" },
  { value: "followup", label: "Follow-up due" },
  { value: "closed", label: "Closed" },
];

export function formatTrackerShortDate(iso: string | null): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
  });
}

export function truncateTrackerNote(notes: string | null): string {
  if (!notes?.trim()) return "No notes yet";
  const clean = notes.replace(/\s+/g, " ").trim();
  return clean.length > 72 ? `${clean.slice(0, 72)}...` : clean;
}
