"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { HelpCircle, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { MatchBreakdown, MatchReason } from "@/db/schema";
import { matchLabel } from "@/lib/match-config";

interface WhyMatchPopoverProps {
  founderName: string;
  score: number;
  reasons: MatchReason[];
  breakdown: MatchBreakdown | null;
}

interface FloatingPosition {
  top: number;
  left: number;
  width: number;
}

const MOBILE_BREAKPOINT_PX = 640;
const VIEWPORT_PADDING_PX = 12;
const POPOVER_GAP_PX = 8;

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "textarea:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

export function WhyMatchPopover({
  founderName,
  score,
  reasons,
  breakdown,
}: WhyMatchPopoverProps) {
  const [open, setOpen] = React.useState(false);
  const [mounted, setMounted] = React.useState(false);
  const [isMobile, setIsMobile] = React.useState(false);
  const [position, setPosition] = React.useState<FloatingPosition>({
    top: 16,
    left: 16,
    width: 360,
  });

  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const popoverRef = React.useRef<HTMLDivElement | null>(null);
  const closeButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = React.useRef(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  const updateLayout = React.useCallback(() => {
    if (typeof window === "undefined") return;
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const mobile = viewportW < MOBILE_BREAKPOINT_PX;
    setIsMobile(mobile);

    if (mobile || !triggerRef.current) {
      return;
    }

    const triggerRect = triggerRef.current.getBoundingClientRect();
    const maxAllowedWidth = Math.min(420, Math.floor(viewportW * 0.92));
    const width = Math.min(380, maxAllowedWidth);
    const measuredHeight =
      popoverRef.current?.offsetHeight && popoverRef.current.offsetHeight > 0
        ? Math.min(popoverRef.current.offsetHeight, Math.floor(viewportH * 0.8))
        : Math.min(340, Math.floor(viewportH * 0.8));

    const spaceBelow = viewportH - triggerRect.bottom - VIEWPORT_PADDING_PX;
    const spaceAbove = triggerRect.top - VIEWPORT_PADDING_PX;
    const openBelow =
      spaceBelow >= measuredHeight + POPOVER_GAP_PX ||
      spaceBelow >= spaceAbove;

    let top = openBelow
      ? triggerRect.bottom + POPOVER_GAP_PX
      : triggerRect.top - measuredHeight - POPOVER_GAP_PX;
    top = Math.max(
      VIEWPORT_PADDING_PX,
      Math.min(top, viewportH - measuredHeight - VIEWPORT_PADDING_PX)
    );

    const desiredLeft = triggerRect.right - width;
    const left = Math.max(
      VIEWPORT_PADDING_PX,
      Math.min(desiredLeft, viewportW - width - VIEWPORT_PADDING_PX)
    );

    setPosition({ top, left, width });
  }, []);

  React.useLayoutEffect(() => {
    if (!open) return;
    updateLayout();
    const rafId = window.requestAnimationFrame(updateLayout);
    return () => window.cancelAnimationFrame(rafId);
  }, [open, updateLayout]);

  React.useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      const timer = window.requestAnimationFrame(() => {
        closeButtonRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(timer);
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      triggerRef.current?.focus();
    }
  }, [open]);

  React.useEffect(() => {
    if (!open) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        return;
      }

      if (event.key === "Tab" && popoverRef.current) {
        const focusable = Array.from(
          popoverRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        );
        if (focusable.length === 0) {
          event.preventDefault();
          popoverRef.current.focus();
          return;
        }

        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (event.shiftKey) {
          if (!active || active === first || !popoverRef.current.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !popoverRef.current.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    function handlePointerDown(event: MouseEvent) {
      const target = event.target as Node | null;
      if (!target) return;
      const inTrigger = triggerRef.current?.contains(target) ?? false;
      const inPopover = popoverRef.current?.contains(target) ?? false;
      if (!inTrigger && !inPopover) {
        setOpen(false);
      }
    }

    window.addEventListener("resize", updateLayout);
    window.addEventListener("scroll", updateLayout, true);
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handlePointerDown);

    return () => {
      window.removeEventListener("resize", updateLayout);
      window.removeEventListener("scroll", updateLayout, true);
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [open, updateLayout]);

  const rows = breakdown
    ? [
        { label: "Same college", value: breakdown.same_college, max: 30 },
        {
          label: "Same past company",
          value: breakdown.same_past_company,
          max: 25,
        },
        { label: "Skills overlap", value: breakdown.skill_overlap, max: 16 },
        {
          label: "Interests overlap",
          value: breakdown.interest_overlap,
          max: 18,
        },
        { label: "Sector match", value: breakdown.sector_match, max: 7 },
        { label: "Same city", value: breakdown.same_city, max: 4 },
        {
          label:
            breakdown.similarity_mode === "semantic"
              ? "Semantic similarity"
              : "Lexical similarity",
          value: breakdown.semantic_similarity,
          max: 15,
        },
      ]
    : [];

  const label = matchLabel(score);

  const dialogBody = (
    <>
      <div className="mb-2.5 flex items-start justify-between gap-2 border-b border-border pb-2">
        <div>
          <div className="flex items-center gap-2">
            <p className="font-semibold text-popover-foreground">
              Score breakdown ({score}/100)
            </p>
            <Badge variant="secondary" className="text-[10px]">
              {label}
            </Badge>
          </div>
          {breakdown && (
            <p className="text-[11px] text-muted-foreground">
              Raw {breakdown.raw_score} / 115 · Mode:{" "}
              {breakdown.similarity_mode}
            </p>
          )}
        </div>
        <button
          ref={closeButtonRef}
          type="button"
          onClick={() => setOpen(false)}
          className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Close match breakdown"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {rows.length > 0 && (
        <div className="space-y-1.5">
          {rows.map((row) => (
            <div
              key={row.label}
              className="flex items-center justify-between gap-2"
            >
              <span className="text-muted-foreground">{row.label}</span>
              <span className="font-mono text-popover-foreground tabular-nums">
                +{row.value} / {row.max}
              </span>
            </div>
          ))}
        </div>
      )}

      {reasons.length > 0 && (
        <div className="mt-3 border-t border-border pt-2.5">
          <p className="mb-1.5 font-medium text-muted-foreground">
            Evidence-backed reasons
          </p>
          <ul className="space-y-1.5">
            {reasons.map((reason, index) => (
              <li key={`${reason.kind}-${index}`} className="leading-snug">
                <span className="font-medium text-popover-foreground">
                  {reason.text}
                </span>
                <span className="text-muted-foreground">
                  {" "}
                  ({reason.evidence})
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );

  const portalContent =
    open && mounted
      ? isMobile
        ? createPortal(
            <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-3">
              <div
                ref={popoverRef}
                role="dialog"
                aria-modal="true"
                aria-label={`Match breakdown for ${founderName}`}
                tabIndex={-1}
                style={{
                  maxWidth: "min(420px, 92vw)",
                  maxHeight: "80vh",
                }}
                className="w-full overflow-y-auto rounded-xl border border-border bg-popover p-4 text-xs text-popover-foreground shadow-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {dialogBody}
              </div>
            </div>,
            document.body
          )
        : createPortal(
            <div
              ref={popoverRef}
              role="dialog"
              aria-modal="false"
              aria-label={`Match breakdown for ${founderName}`}
              tabIndex={-1}
              style={{
                position: "fixed",
                top: position.top,
                left: position.left,
                width: position.width,
                maxWidth: "min(420px, 92vw)",
                maxHeight: "80vh",
              }}
              className="z-50 overflow-y-auto rounded-lg border border-border bg-popover p-4 text-xs text-popover-foreground shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {dialogBody}
            </div>,
            document.body
          )
      : null;

  return (
    <div>
      <Button
        ref={triggerRef}
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <HelpCircle className="h-3.5 w-3.5" />
        Why this match
      </Button>
      {portalContent}
    </div>
  );
}
