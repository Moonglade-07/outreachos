"use client";

import * as React from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  AlertCircle,
  ArrowUpDown,
  Clock,
  ExternalLink,
  Inbox,
  LayoutGrid,
  Table2,
  X,
} from "lucide-react";
import Link from "next/link";
import useSWR from "swr";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import type { OutreachStatus } from "@/db/schema";
import { useFocusTrap } from "@/lib/use-focus-trap";
import type { TrackerBoardPayload, TrackerRowItem } from "@/lib/tracker";
import {
  computeTrackerStats,
  getTrackerColumn,
  isFollowupOverdue,
  type TrackerColumnKey,
} from "@/lib/tracker-utils";

interface TrackerClientProps {
  initialData: TrackerBoardPayload;
}

const COLUMNS: Array<{ key: TrackerColumnKey; label: string }> = [
  { key: "drafted", label: "Drafted" },
  { key: "sent_test", label: "Sent (test)" },
  { key: "replied", label: "Replied" },
  { key: "followup", label: "Follow-up due" },
  { key: "closed", label: "Closed" },
];

const STATUS_OPTIONS: Array<{ value: OutreachStatus; label: string }> = [
  { value: "drafted", label: "Drafted" },
  { value: "sent_test", label: "Sent (test)" },
  { value: "replied", label: "Replied" },
  { value: "followup", label: "Follow-up due" },
  { value: "closed", label: "Closed" },
];

type SortField = "founderName" | "startupName" | "status" | "matchScore" | "updatedAt";

async function fetchTracker(url: string): Promise<TrackerBoardPayload> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error("Failed to load outreach tracker.");
  }
  return (await res.json()) as TrackerBoardPayload;
}

function formatShortDate(iso: string | null): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
  });
}

function truncateNote(notes: string | null): string {
  if (!notes?.trim()) return "No notes yet";
  const clean = notes.replace(/\s+/g, " ").trim();
  return clean.length > 72 ? `${clean.slice(0, 72)}...` : clean;
}

interface SortableTrackerCardProps {
  item: TrackerRowItem;
  columnKey: TrackerColumnKey;
  overdue: boolean;
  onOpen: (item: TrackerRowItem) => void;
  onStatusChange: (itemId: number, nextStatus: OutreachStatus) => void;
}

function SortableTrackerCard({
  item,
  columnKey,
  overdue,
  onOpen,
  onStatusChange,
}: SortableTrackerCardProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: String(item.id),
    data: { column: columnKey },
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.45 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      role="button"
      tabIndex={0}
      onClick={() => onOpen(item)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(item);
        }
      }}
      className="cursor-grab rounded-lg border border-border bg-card p-3 shadow-sm transition-colors hover:border-primary/40 hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-foreground">
            {item.founderName}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {item.startupName}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1">
          {item.isDemo && (
            <Badge variant="outline" className="text-[10px]">
              demo
            </Badge>
          )}
          {overdue && (
            <Badge
              variant="outline"
              className="border-warning/60 bg-warning/15 text-[10px] text-warning"
            >
              Overdue
            </Badge>
          )}
        </div>
      </div>

      <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">
        {truncateNote(item.notes)}
      </p>

      <div className="mt-3 flex items-center justify-between gap-2 border-t pt-2">
        <span className="flex items-center gap-1 text-[11px] text-muted-foreground tabular-nums">
          <Clock className="h-3 w-3" />
          {formatShortDate(item.sentAt ?? item.updatedAt)}
        </span>

        <select
          aria-label={`Change status for ${item.founderName}`}
          value={item.status}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          onChange={(e) =>
            onStatusChange(item.id, e.target.value as OutreachStatus)
          }
          className="h-7 rounded border border-input bg-background px-1.5 text-[11px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {STATUS_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {(columnKey === "sent_test" || columnKey === "followup") && (
        <div className="mt-2 flex justify-end">
          <Link
            href={`/drafts/${item.founderId}?followup=1`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="inline-flex h-7 items-center rounded-md border border-input bg-background px-2.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
          >
            Draft follow-up
          </Link>
        </div>
      )}
    </div>
  );
}

interface DroppableColumnProps {
  columnKey: TrackerColumnKey;
  label: string;
  items: TrackerRowItem[];
  onOpen: (item: TrackerRowItem) => void;
  onStatusChange: (itemId: number, nextStatus: OutreachStatus) => void;
}

function DroppableColumn({
  columnKey,
  label,
  items,
  onOpen,
  onStatusChange,
}: DroppableColumnProps) {
  const { setNodeRef, isOver } = useDroppable({
    id: columnKey,
    data: { column: columnKey },
  });

  return (
    <div
      ref={setNodeRef}
      className={`flex min-h-[280px] w-[280px] shrink-0 flex-col rounded-lg border p-3 transition-colors lg:w-auto lg:shrink ${
        isOver
          ? "border-primary bg-primary/5"
          : "border-border bg-muted/35"
      }`}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">{label}</h2>
        <Badge variant="secondary" className="tabular-nums text-xs">
          {items.length}
        </Badge>
      </div>

      <SortableContext
        items={items.map((item) => String(item.id))}
        strategy={verticalListSortingStrategy}
      >
        <div className="flex flex-1 flex-col gap-2.5">
          {items.length === 0 ? (
            <div className="flex flex-1 items-center justify-center rounded-md border border-dashed border-border/70 p-4 text-center text-xs text-muted-foreground">
              Drop card here
            </div>
          ) : (
            items.map((item) => (
              <SortableTrackerCard
                key={item.id}
                item={item}
                columnKey={columnKey}
                overdue={isFollowupOverdue(item)}
                onOpen={onOpen}
                onStatusChange={onStatusChange}
              />
            ))
          )}
        </div>
      </SortableContext>
    </div>
  );
}

export function TrackerClient({ initialData }: TrackerClientProps) {
  const { toast } = useToast();
  const { data, error, isLoading, mutate } = useSWR<TrackerBoardPayload>(
    "/api/outreach",
    fetchTracker,
    {
      fallbackData: initialData,
      dedupingInterval: 2000,
      revalidateOnFocus: false,
    }
  );

  const [viewMode, setViewMode] = React.useState<"board" | "table">("board");
  const [sortField, setSortField] = React.useState<SortField>("updatedAt");
  const [sortAsc, setSortAsc] = React.useState(false);

  const [activeDragId, setActiveDragId] = React.useState<string | null>(null);
  const [selectedId, setSelectedId] = React.useState<number | null>(null);
  const [noteDraft, setNoteDraft] = React.useState("");
  const [savingNote, setSavingNote] = React.useState<"idle" | "saving" | "saved" | "error">("idle");
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [loadingDemo, setLoadingDemo] = React.useState(false);

  const noteTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSavedNoteRef = React.useRef<{ id: number; text: string } | null>(
    null
  );
  const sidePanelRef = React.useRef<HTMLElement | null>(null);
  const closePanelBtnRef = React.useRef<HTMLButtonElement | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const items = React.useMemo(() => data?.items ?? [], [data]);
  const stats = React.useMemo(() => computeTrackerStats(items), [items]);
  const selectedItem = React.useMemo(
    () => items.find((item) => item.id === selectedId) ?? null,
    [items, selectedId]
  );

  React.useEffect(() => {
    if (!selectedItem) {
      lastSavedNoteRef.current = null;
      return;
    }
    const text = selectedItem.notes ?? "";
    setNoteDraft(text);
    lastSavedNoteRef.current = { id: selectedItem.id, text };
    setSavingNote("idle");
  }, [selectedItem?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const closeSidePanel = React.useCallback(() => setSelectedId(null), []);
  useFocusTrap({
    active: selectedItem !== null,
    containerRef: sidePanelRef,
    initialFocusRef: closePanelBtnRef,
    onClose: closeSidePanel,
  });

  const columnsMap = React.useMemo(() => {
    const map: Record<TrackerColumnKey, TrackerRowItem[]> = {
      drafted: [],
      sent_test: [],
      replied: [],
      followup: [],
      closed: [],
    };
    for (const item of items) {
      map[getTrackerColumn(item)].push(item);
    }
    return map;
  }, [items]);

  const sortedTableItems = React.useMemo(() => {
    const list = [...items];
    list.sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case "founderName":
          cmp = a.founderName.localeCompare(b.founderName);
          break;
        case "startupName":
          cmp = a.startupName.localeCompare(b.startupName);
          break;
        case "status":
          cmp = getTrackerColumn(a).localeCompare(getTrackerColumn(b));
          break;
        case "matchScore":
          cmp = (a.matchScore ?? -1) - (b.matchScore ?? -1);
          break;
        case "updatedAt":
        default:
          cmp = a.updatedAt.localeCompare(b.updatedAt);
          break;
      }
      return sortAsc ? cmp : -cmp;
    });
    return list;
  }, [items, sortField, sortAsc]);

  async function handleLoadDemoActivity() {
    setActionError(null);
    setLoadingDemo(true);
    try {
      const res = await fetch("/api/outreach/demo", { method: "POST" });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error || "Could not load demo activity.");
      }
      const nextPayload = (await res.json()) as TrackerBoardPayload;
      await mutate(
        {
          hasSession: nextPayload.hasSession,
          items: nextPayload.items,
          stats: nextPayload.stats,
        },
        { revalidate: false }
      );
      toast({
        variant: "success",
        title: "Demo activity loaded",
        description: `${nextPayload.items.length} sample cards added.`,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Could not load demo activity.";
      setActionError(msg);
      toast({
        variant: "error",
        title: "Failed to load demo activity",
        description: msg,
      });
    } finally {
      setLoadingDemo(false);
    }
  }

  async function patchOutreachOptimistic(
    id: number,
    patch: { status?: OutreachStatus; notes?: string | null }
  ) {
    const previousPayload = data ?? initialData;
    const nowIso = new Date().toISOString();

    const optimisticItems = previousPayload.items.map((item) => {
      if (item.id !== id) return item;
      const nextStatus = patch.status ?? item.status;
      let nextSentAt = item.sentAt;
      let nextFollowup = item.followupDueAt;

      if (patch.status === "sent_test") {
        if (!nextSentAt) nextSentAt = nowIso;
        if (!nextFollowup) {
          nextFollowup = new Date(
            Date.parse(nextSentAt) + 5 * 86_400_000
          ).toISOString();
        }
      } else if (patch.status === "replied") {
        nextFollowup = null;
      }

      return {
        ...item,
        status: nextStatus,
        notes: patch.notes !== undefined ? patch.notes : item.notes,
        sentAt: nextSentAt,
        followupDueAt: nextFollowup,
        updatedAt: nowIso,
      };
    });

    const optimisticPayload: TrackerBoardPayload = {
      ...previousPayload,
      items: optimisticItems,
      stats: computeTrackerStats(optimisticItems),
    };

    setActionError(null);
    await mutate(optimisticPayload, { revalidate: false });

    try {
      const res = await fetch("/api/outreach", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...patch }),
      });

      const body = (await res.json().catch(() => null)) as {
        item?: TrackerRowItem;
        error?: string;
      } | null;

      if (!res.ok || !body?.item) {
        throw new Error(body?.error || "Failed to update outreach row.");
      }

      const confirmedItems = optimisticItems.map((row) =>
        row.id === id ? body.item! : row
      );
      await mutate(
        {
          ...previousPayload,
          items: confirmedItems,
          stats: computeTrackerStats(confirmedItems),
        },
        { revalidate: false }
      );
      return true;
    } catch (err) {
      await mutate(previousPayload, { revalidate: false });
      const msg =
        err instanceof Error ? err.message : "Could not save outreach change.";
      setActionError(msg);
      toast({
        variant: "error",
        title: "Update failed",
        description: msg,
      });
      return false;
    }
  }

  function handleStatusChange(itemId: number, nextStatus: OutreachStatus) {
    void patchOutreachOptimistic(itemId, { status: nextStatus }).then((ok) => {
      if (ok) {
        toast({ variant: "success", title: "Outreach status updated" });
      }
    });
  }

  function handleNoteChange(nextText: string) {
    setNoteDraft(nextText);
    if (!selectedItem) return;

    const targetId = selectedItem.id;
    if (noteTimerRef.current) {
      clearTimeout(noteTimerRef.current);
    }

    setSavingNote("saving");
    noteTimerRef.current = setTimeout(async () => {
      if (
        lastSavedNoteRef.current?.id === targetId &&
        lastSavedNoteRef.current?.text === nextText
      ) {
        setSavingNote("saved");
        return;
      }
      const ok = await patchOutreachOptimistic(targetId, { notes: nextText });
      if (ok) {
        lastSavedNoteRef.current = { id: targetId, text: nextText };
        setSavingNote("saved");
      } else {
        setSavingNote("error");
      }
    }, 450);
  }

  function resolveTargetColumn(overId: string): TrackerColumnKey | null {
    if (COLUMNS.some((col) => col.key === overId)) {
      return overId as TrackerColumnKey;
    }
    const numericId = Number.parseInt(overId, 10);
    if (!Number.isFinite(numericId)) return null;
    const match = items.find((item) => item.id === numericId);
    return match ? getTrackerColumn(match) : null;
  }

  function handleDragStart(event: DragStartEvent) {
    setActiveDragId(String(event.active.id));
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveDragId(null);
    const { active, over } = event;
    if (!over) return;

    const draggedId = Number.parseInt(String(active.id), 10);
    const draggedItem = items.find((i) => i.id === draggedId);
    if (!draggedItem) return;

    const targetCol = resolveTargetColumn(String(over.id));
    if (!targetCol) return;

    const currentCol = getTrackerColumn(draggedItem);
    if (targetCol === currentCol) return;

    handleStatusChange(draggedItem.id, targetCol as OutreachStatus);
  }

  function toggleSort(field: SortField) {
    if (sortField === field) {
      setSortAsc((prev) => !prev);
    } else {
      setSortField(field);
      setSortAsc(field === "founderName" || field === "startupName");
    }
  }

  const activeDragItem = React.useMemo(
    () =>
      activeDragId
        ? items.find((item) => String(item.id) === activeDragId) ?? null
        : null,
    [activeDragId, items]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">
            Outreach tracker
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Track drafts, test sends, replies, and 5-day follow-up reminders.
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Statuses after sending are updated by you. Emails here only ever go
            to your own test address.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Tracker view"
            className="inline-flex rounded-md border border-border bg-background p-0.5"
          >
            <Button
              type="button"
              size="sm"
              variant={viewMode === "board" ? "secondary" : "ghost"}
              onClick={() => setViewMode("board")}
            >
              <LayoutGrid className="h-4 w-4" />
              Board
            </Button>
            <Button
              type="button"
              size="sm"
              variant={viewMode === "table" ? "secondary" : "ghost"}
              onClick={() => setViewMode("table")}
            >
              <Table2 className="h-4 w-4" />
              Table
            </Button>
          </div>
        </div>
      </div>

      {/* Stats row */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Contacted", value: stats.contacted },
          { label: "Replied", value: stats.replied },
          { label: "Reply rate", value: stats.replyRateLabel },
          { label: "Follow-ups due", value: stats.followupsDue },
        ].map((stat) => (
          <Card key={stat.label}>
            <CardHeader className="pb-2">
              <CardDescription>{stat.label}</CardDescription>
              <CardTitle className="text-2xl tabular-nums">
                {stat.value}
              </CardTitle>
            </CardHeader>
          </Card>
        ))}
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>Failed to load outreach tracker.</span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void mutate()}
          >
            Retry
          </Button>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
        >
          {actionError}
        </div>
      )}

      {isLoading && !data ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
          {COLUMNS.map((col) => (
            <div
              key={col.key}
              className="space-y-3 rounded-lg border border-border bg-muted/35 p-3"
            >
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center gap-4 py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted">
              <Inbox className="h-5 w-5 text-muted-foreground" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">
                No outreach yet. Draft an email from a founder profile.
              </p>
              <p className="text-xs text-muted-foreground">
                Drafts and test sends automatically appear here so you can track
                follow-ups and replies.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <Button size="sm" asChild>
                <Link href="/people">Browse ranked founders</Link>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={loadingDemo}
                onClick={() => void handleLoadDemoActivity()}
              >
                {loadingDemo ? "Loading demo activity..." : "Load demo activity"}
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : viewMode === "board" ? (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
        >
          <div className="-mx-2 overflow-x-auto px-2 pb-2">
            <div className="flex min-w-max gap-4 lg:grid lg:min-w-0 lg:grid-cols-5">
              {COLUMNS.map((col) => (
                <DroppableColumn
                  key={col.key}
                  columnKey={col.key}
                  label={col.label}
                  items={columnsMap[col.key]}
                  onOpen={(item) => setSelectedId(item.id)}
                  onStatusChange={handleStatusChange}
                />
              ))}
            </div>
          </div>

          <DragOverlay>
            {activeDragItem ? (
              <div className="w-56 rounded-lg border border-primary bg-card p-3 shadow-lg">
                <p className="text-sm font-semibold">
                  {activeDragItem.founderName}
                </p>
                <p className="text-xs text-muted-foreground">
                  {activeDragItem.startupName}
                </p>
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      ) : (
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => toggleSort("founderName")}
                      className="inline-flex items-center gap-1 font-medium hover:text-foreground"
                    >
                      Founder <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => toggleSort("startupName")}
                      className="inline-flex items-center gap-1 font-medium hover:text-foreground"
                    >
                      Startup <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => toggleSort("status")}
                      className="inline-flex items-center gap-1 font-medium hover:text-foreground"
                    >
                      Status <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => toggleSort("matchScore")}
                      className="inline-flex items-center gap-1 font-medium hover:text-foreground"
                    >
                      Score <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => toggleSort("updatedAt")}
                      className="inline-flex items-center gap-1 font-medium hover:text-foreground"
                    >
                      Last updated <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {sortedTableItems.map((item) => {
                  const overdue = isFollowupOverdue(item);
                  return (
                    <tr
                      key={item.id}
                      onClick={() => setSelectedId(item.id)}
                      className="cursor-pointer transition-colors hover:bg-muted/40"
                    >
                      <td className="px-4 py-3 font-medium">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedId(item.id)}
                            className="rounded-sm text-left font-medium text-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {item.founderName}
                          </button>
                          {item.isDemo && (
                            <Badge variant="outline" className="text-[10px]">
                              demo
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {item.startupName}
                      </td>
                      <td
                        className="px-4 py-3"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center gap-1.5">
                          <select
                            aria-label={`Change status for ${item.founderName}`}
                            value={item.status}
                            onChange={(e) =>
                              handleStatusChange(
                                item.id,
                                e.target.value as OutreachStatus
                              )
                            }
                            className="h-8 rounded border border-input bg-background px-2 text-xs"
                          >
                            {STATUS_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                          {overdue && (
                            <Badge
                              variant="outline"
                              className="border-warning/60 bg-warning/15 text-[10px] text-warning"
                            >
                              Overdue
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        {item.matchScore !== null
                          ? Math.round(item.matchScore)
                          : "—"}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-muted-foreground">
                        {formatShortDate(item.sentAt ?? item.updatedAt)}
                      </td>
                      <td className="max-w-xs truncate px-4 py-3 text-xs text-muted-foreground">
                        {truncateNote(item.notes)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* Side panel */}
      {selectedItem && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/50"
          onClick={closeSidePanel}
        >
          <aside
            ref={sidePanelRef}
            role="dialog"
            aria-modal="true"
            aria-label={`${selectedItem.founderName} details`}
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-lg flex-col overflow-y-auto border-l border-border bg-popover p-6 text-popover-foreground shadow-2xl focus-visible:outline-none"
          >
            <div className="flex items-start justify-between gap-4 border-b pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-semibold">
                    {selectedItem.founderName}
                  </h2>
                  {selectedItem.isDemo && (
                    <Badge variant="outline" className="text-xs">
                      demo
                    </Badge>
                  )}
                  {isFollowupOverdue(selectedItem) && (
                    <Badge
                      variant="outline"
                      className="border-warning/60 bg-warning/15 text-xs text-warning"
                    >
                      Overdue
                    </Badge>
                  )}
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  {selectedItem.founderRole ? `${selectedItem.founderRole} at ` : ""}
                  {selectedItem.startupName}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  {selectedItem.matchScore !== null && (
                    <Badge variant="secondary" className="tabular-nums">
                      Match score: {Math.round(selectedItem.matchScore)}
                    </Badge>
                  )}
                  <Link
                    href={`/people/${selectedItem.founderId}`}
                    className="inline-flex items-center gap-1 text-primary hover:underline"
                  >
                    Founder profile
                    <ExternalLink className="h-3 w-3" />
                  </Link>
                  {(getTrackerColumn(selectedItem) === "sent_test" ||
                    getTrackerColumn(selectedItem) === "followup") && (
                    <Link
                      href={`/drafts/${selectedItem.founderId}?followup=1`}
                      className="inline-flex h-7 items-center rounded-md border border-input bg-background px-2.5 text-xs font-medium text-foreground hover:bg-muted"
                    >
                      Draft follow-up
                    </Link>
                  )}
                </div>
              </div>

              <Button
                ref={closePanelBtnRef}
                type="button"
                variant="ghost"
                size="sm"
                aria-label="Close panel"
                onClick={closeSidePanel}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>

            <div className="mt-4 space-y-5">
              <div className="space-y-1.5">
                <label
                  htmlFor="panel-status-select"
                  className="text-xs font-medium text-muted-foreground"
                >
                  Status
                </label>
                <select
                  id="panel-status-select"
                  value={selectedItem.status}
                  onChange={(e) =>
                    handleStatusChange(
                      selectedItem.id,
                      e.target.value as OutreachStatus
                    )
                  }
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                >
                  {STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="panel-notes-textarea"
                    className="font-medium text-muted-foreground"
                  >
                    Notes (autosaves)
                  </label>
                  <span className="text-muted-foreground">
                    {savingNote === "saving"
                      ? "Saving..."
                      : savingNote === "saved"
                        ? "Saved"
                        : savingNote === "error"
                          ? "Save failed"
                          : ""}
                  </span>
                </div>
                <Textarea
                  id="panel-notes-textarea"
                  value={noteDraft}
                  onChange={(e) => handleNoteChange(e.target.value)}
                  rows={4}
                  placeholder="Add outreach notes, replies, or interview context..."
                />
              </div>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Draft text (read only)</CardTitle>
                  <CardDescription className="text-xs">
                    Subject: {selectedItem.draftSubject}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <pre className="whitespace-pre-wrap break-words rounded-md bg-muted/50 p-3 font-sans text-xs leading-relaxed text-foreground">
                    {selectedItem.draftBody}
                  </pre>
                </CardContent>
              </Card>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
