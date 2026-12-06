"use client";

import * as React from "react";
import { HelpCircle, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { MatchBreakdown, MatchReason } from "@/db/schema";

interface WhyMatchPopoverProps {
  founderName: string;
  score: number;
  reasons: MatchReason[];
  breakdown: MatchBreakdown | null;
}

export function WhyMatchPopover({
  founderName,
  score,
  reasons,
  breakdown,
}: WhyMatchPopoverProps) {
  const [open, setOpen] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!open) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    function handleClickOutside(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [open]);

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

  return (
    <div ref={containerRef} className="relative">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
      >
        <HelpCircle className="h-3.5 w-3.5" />
        Why this match
      </Button>

      {open && (
        <div
          role="dialog"
          aria-label={`Match breakdown for ${founderName}`}
          className="absolute right-0 bottom-9 z-30 w-80 rounded-lg border bg-popover p-3.5 text-xs text-popover-foreground shadow-lg"
        >
          <div className="mb-2 flex items-center justify-between gap-2 border-b pb-2">
            <div>
              <p className="font-semibold">Score breakdown ({score}/100)</p>
              {breakdown && (
                <p className="text-[11px] text-muted-foreground">
                  Raw {breakdown.raw_score} / 115 · Mode:{" "}
                  {breakdown.similarity_mode}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
              aria-label="Close match breakdown"
            >
              <X className="h-3.5 w-3.5" />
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
                  <span className="font-mono tabular-nums">
                    +{row.value} / {row.max}
                  </span>
                </div>
              ))}
            </div>
          )}

          {reasons.length > 0 && (
            <div className="mt-2.5 border-t pt-2">
              <p className="mb-1 font-medium text-muted-foreground">
                Evidence-backed reasons
              </p>
              <ul className="space-y-1">
                {reasons.map((reason, index) => (
                  <li key={`${reason.kind}-${index}`} className="leading-snug">
                    <span className="font-medium">{reason.text}</span>
                    <span className="text-muted-foreground">
                      {" "}
                      ({reason.evidence})
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
