"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { FlowStepper } from "@/components/flow-stepper";
import { ThemeToggle } from "@/components/theme-toggle";
import { cn } from "@/lib/utils";

interface NavItem {
  label: string;
  href: string;
  isActive: (pathname: string, savedParam: string | null) => boolean;
}

const NAV_ITEMS: NavItem[] = [
  {
    label: "Profile",
    href: "/onboarding",
    isActive: (pathname) => pathname === "/onboarding",
  },
  {
    label: "People",
    href: "/people",
    isActive: (pathname, savedParam) =>
      pathname.startsWith("/people") &&
      savedParam !== "1" &&
      savedParam !== "true",
  },
  {
    label: "Saved",
    href: "/people?saved=1",
    isActive: (pathname, savedParam) =>
      pathname.startsWith("/people") &&
      (savedParam === "1" || savedParam === "true"),
  },
  {
    label: "Tracker",
    href: "/tracker",
    isActive: (pathname) => pathname.startsWith("/tracker"),
  },
  {
    label: "How it works",
    href: "/how-it-works",
    isActive: (pathname) => pathname === "/how-it-works",
  },
];

export function SiteHeader() {
  const pathname = usePathname() || "/";
  const searchParams = useSearchParams();
  const savedParam = searchParams.get("saved");

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-6">
        <Link
          href="/"
          className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span>OutreachOS</span>
        </Link>

        <div className="flex items-center gap-2">
          <nav
            aria-label="Primary"
            className="flex flex-wrap items-center gap-1.5"
          >
            {NAV_ITEMS.map((item) => {
              const active = item.isActive(pathname, savedParam);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "inline-flex h-8 items-center rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
          <ThemeToggle />
        </div>
      </div>
      <FlowStepper />
    </header>
  );
}

export function SiteHeaderFallback() {
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-6">
        <span className="text-sm font-semibold tracking-tight text-foreground">
          OutreachOS
        </span>
        <div className="flex items-center gap-2">
          <nav aria-label="Primary" className="flex items-center gap-1.5">
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="inline-flex h-8 items-center rounded-md px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <span
            aria-hidden="true"
            className="inline-flex h-8 w-8 rounded-md border border-border bg-background"
          />
        </div>
      </div>
    </header>
  );
}
