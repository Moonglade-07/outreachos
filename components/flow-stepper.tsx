"use client";

import * as React from "react";
import { Check, ChevronRight } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

interface FlowStep {
  key: "profile" | "people" | "draft" | "track";
  label: string;
  href: string;
}

const FLOW_STEPS: FlowStep[] = [
  { key: "profile", label: "Profile", href: "/onboarding" },
  { key: "people", label: "People", href: "/people" },
  { key: "draft", label: "Draft", href: "/drafts" },
  { key: "track", label: "Track", href: "/tracker" },
];

function resolveStepIndex(pathname: string): number {
  if (pathname === "/onboarding" || pathname.startsWith("/onboarding/")) {
    return 0;
  }
  if (pathname === "/people" || pathname.startsWith("/people/")) {
    return 1;
  }
  if (pathname.startsWith("/drafts/")) {
    return 2;
  }
  if (pathname === "/tracker" || pathname.startsWith("/tracker/")) {
    return 3;
  }
  return -1;
}

export function FlowStepper() {
  const pathname = usePathname() || "/";
  const activeIndex = resolveStepIndex(pathname);

  if (activeIndex < 0) {
    return null;
  }

  return (
    <div className="border-t border-border bg-muted/40">
      <div className="mx-auto max-w-6xl px-6 py-2">
        <nav aria-label="Progress">
          <ol className="flex flex-wrap items-center gap-1.5 text-xs">
            {FLOW_STEPS.map((step, index) => {
              const isCompleted = index < activeIndex;
              const isCurrent = index === activeIndex;

              return (
                <li key={step.key} className="inline-flex items-center gap-1.5">
                  {index > 0 && (
                    <ChevronRight
                      className="h-3.5 w-3.5 text-muted-foreground"
                      aria-hidden="true"
                    />
                  )}

                  {isCompleted ? (
                    <Link
                      href={step.href}
                      className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium text-foreground transition-colors hover:bg-muted hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Check
                        className="h-3 w-3 text-success"
                        aria-hidden="true"
                      />
                      <span>{step.label}</span>
                      <span className="sr-only"> (completed)</span>
                    </Link>
                  ) : isCurrent ? (
                    <span
                      aria-current="step"
                      className="inline-flex items-center gap-1 rounded border border-primary/30 bg-card px-2 py-0.5 font-semibold text-foreground shadow-sm"
                    >
                      <span>{step.label}</span>
                    </span>
                  ) : (
                    <span
                      className={cn(
                        "inline-flex items-center rounded px-2 py-0.5 text-muted-foreground"
                      )}
                    >
                      {step.label}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </nav>
      </div>
    </div>
  );
}
