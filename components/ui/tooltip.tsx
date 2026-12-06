"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

interface TooltipProps {
  content: string;
  children: React.ReactNode;
  className?: string;
}

const TOOLTIP_OFFSET_PX = 6;
const VIEWPORT_MARGIN_PX = 10;

export function Tooltip({ content, children, className }: TooltipProps) {
  const [open, setOpen] = React.useState(false);
  const [mounted, setMounted] = React.useState(false);
  const [coords, setCoords] = React.useState<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });

  const wrapperRef = React.useRef<HTMLSpanElement | null>(null);
  const tooltipRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  const updateCoords = React.useCallback(() => {
    if (!wrapperRef.current || typeof window === "undefined") return;
    const triggerRect = wrapperRef.current.getBoundingClientRect();
    const tooltipW = tooltipRef.current?.offsetWidth ?? 240;
    const tooltipH = tooltipRef.current?.offsetHeight ?? 36;

    const spaceAbove = triggerRect.top - VIEWPORT_MARGIN_PX;
    const showAbove = spaceAbove >= tooltipH + TOOLTIP_OFFSET_PX;

    let top = showAbove
      ? triggerRect.top - tooltipH - TOOLTIP_OFFSET_PX
      : triggerRect.bottom + TOOLTIP_OFFSET_PX;
    top = Math.max(
      VIEWPORT_MARGIN_PX,
      Math.min(top, window.innerHeight - tooltipH - VIEWPORT_MARGIN_PX)
    );

    const desiredLeft = triggerRect.left + triggerRect.width / 2 - tooltipW / 2;
    const left = Math.max(
      VIEWPORT_MARGIN_PX,
      Math.min(desiredLeft, window.innerWidth - tooltipW - VIEWPORT_MARGIN_PX)
    );

    setCoords({ top, left });
  }, []);

  React.useLayoutEffect(() => {
    if (!open) return;
    updateCoords();
  }, [open, updateCoords]);

  React.useEffect(() => {
    if (!open) return;
    function onEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }
    window.addEventListener("scroll", updateCoords, true);
    window.addEventListener("resize", updateCoords);
    document.addEventListener("keydown", onEscape);
    return () => {
      window.removeEventListener("scroll", updateCoords, true);
      window.removeEventListener("resize", updateCoords);
      document.removeEventListener("keydown", onEscape);
    };
  }, [open, updateCoords]);

  return (
    <span
      ref={wrapperRef}
      className={cn("inline-flex", className)}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={(e) => {
        if (!wrapperRef.current?.contains(e.relatedTarget as Node | null)) {
          setOpen(false);
        }
      }}
    >
      {children}
      {open && mounted
        ? createPortal(
            <div
              ref={tooltipRef}
              role="tooltip"
              style={{
                position: "fixed",
                top: coords.top,
                left: coords.left,
                maxWidth: "min(360px, 90vw)",
              }}
              className="pointer-events-none z-50 rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md"
            >
              {content}
            </div>,
            document.body
          )
        : null}
    </span>
  );
}
