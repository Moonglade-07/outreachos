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
import { Clock } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import type { OutreachStatus } from "@/db/schema";
import type { TrackerRowItem } from "@/lib/tracker";
import {
  getTrackerColumn,
  isFollowupOverdue,
  type TrackerColumnKey,
} from "@/lib/tracker-utils";
import {
  TRACKER_COLUMNS,
  TRACKER_STATUS_OPTIONS,
  formatTrackerShortDate,
  truncateTrackerNote,
} from "@/lib/tracker-view";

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
        {truncateTrackerNote(item.notes)}
      </p>

      <div className="mt-3 flex items-center justify-between gap-2 border-t pt-2">
        <span className="flex items-center gap-1 text-[11px] text-muted-foreground tabular-nums">
          <Clock className="h-3 w-3" aria-hidden="true" />
          {formatTrackerShortDate(item.sentAt ?? item.updatedAt)}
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
          {TRACKER_STATUS_OPTIONS.map((opt) => (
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
            className="inline-flex h-7 items-center rounded-md border border-input bg-background px-2.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
        isOver ? "border-primary bg-primary/5" : "border-border bg-muted/35"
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

export interface TrackerDndBoardProps {
  items: TrackerRowItem[];
  columnsMap: Record<TrackerColumnKey, TrackerRowItem[]>;
  onOpen: (item: TrackerRowItem) => void;
  onStatusChange: (itemId: number, nextStatus: OutreachStatus) => void;
}

export function TrackerDndBoard({
  items,
  columnsMap,
  onOpen,
  onStatusChange,
}: TrackerDndBoardProps) {
  const [activeDragId, setActiveDragId] = React.useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const activeDragItem = React.useMemo(
    () =>
      activeDragId
        ? items.find((item) => String(item.id) === activeDragId) ?? null
        : null,
    [activeDragId, items]
  );

  function resolveTargetColumn(overId: string): TrackerColumnKey | null {
    if (TRACKER_COLUMNS.some((col) => col.key === overId)) {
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

    onStatusChange(draggedItem.id, targetCol as OutreachStatus);
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <div className="-mx-2 overflow-x-auto px-2 pb-2">
        <div className="flex min-w-max gap-4 lg:grid lg:min-w-0 lg:grid-cols-5">
          {TRACKER_COLUMNS.map((col) => (
            <DroppableColumn
              key={col.key}
              columnKey={col.key}
              label={col.label}
              items={columnsMap[col.key]}
              onOpen={onOpen}
              onStatusChange={onStatusChange}
            />
          ))}
        </div>
      </div>

      <DragOverlay>
        {activeDragItem ? (
          <div className="w-56 rounded-lg border border-primary bg-card p-3 shadow-lg">
            <p className="text-sm font-semibold">{activeDragItem.founderName}</p>
            <p className="text-xs text-muted-foreground">
              {activeDragItem.startupName}
            </p>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
