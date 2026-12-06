"use client";

import * as React from "react";
import useSWR from "swr";
import {
  AlertCircle,
  ArrowLeft,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Search,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { matchLabel } from "@/lib/match-config";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ScoreRing } from "@/components/people/score-ring";
import { WhyMatchPopover } from "@/components/people/why-match-popover";
import { formatEmailBadge, getInitials } from "@/lib/email-display";
import type { PeoplePageResponse } from "@/lib/people";

export interface PeopleInitialFilters {
  q?: string;
  sector?: string;
  city?: string;
  stage?: string;
  saved?: boolean;
  page?: number;
}

interface PeopleClientProps {
  initialData: PeoplePageResponse;
  initialFilters?: PeopleInitialFilters;
}

const DEFAULT_PAGE_SIZE = 12;

async function fetchPeople(url: string): Promise<PeoplePageResponse> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Request failed (${response.status})`);
  }
  return (await response.json()) as PeoplePageResponse;
}

export function PeopleClient({
  initialData,
  initialFilters,
}: PeopleClientProps) {
  const initialQ = initialFilters?.q?.trim() ?? "";
  const initialSector = initialFilters?.sector?.trim() || "all";
  const initialCity = initialFilters?.city?.trim() || "all";
  const initialStage = initialFilters?.stage?.trim() || "all";
  const initialSaved = Boolean(initialFilters?.saved);
  const initialPage = initialFilters?.page ?? 1;

  const [searchInput, setSearchInput] = React.useState(initialQ);
  const [debouncedQ, setDebouncedQ] = React.useState(initialQ);
  const [sector, setSector] = React.useState(initialSector);
  const [city, setCity] = React.useState(initialCity);
  const [stage, setStage] = React.useState(initialStage);
  const [savedOnly, setSavedOnly] = React.useState(initialSaved);
  const [page, setPage] = React.useState(initialPage);

  const prevSearchRef = React.useRef(initialQ);

  React.useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === prevSearchRef.current) return;
    const timer = setTimeout(() => {
      prevSearchRef.current = trimmed;
      setDebouncedQ(trimmed);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const filterQueryString = React.useMemo(() => {
    const params = new URLSearchParams();
    if (debouncedQ) params.set("q", debouncedQ);
    if (sector !== "all") params.set("sector", sector);
    if (city !== "all") params.set("city", city);
    if (stage !== "all") params.set("stage", stage);
    if (savedOnly) params.set("saved", "1");
    if (page > 1) params.set("page", String(page));
    return params.toString();
  }, [debouncedQ, sector, city, stage, savedOnly, page]);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const targetUrl = filterQueryString
      ? `/people?${filterQueryString}`
      : "/people";
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    if (currentUrl !== targetUrl) {
      window.history.replaceState(null, "", targetUrl);
    }
  }, [filterQueryString]);

  const queryUrl = React.useMemo(() => {
    const params = new URLSearchParams();
    if (debouncedQ) params.set("q", debouncedQ);
    if (sector !== "all") params.set("sector", sector);
    if (city !== "all") params.set("city", city);
    if (stage !== "all") params.set("stage", stage);
    if (savedOnly) params.set("saved", "1");
    params.set("page", String(page));
    params.set("pageSize", String(DEFAULT_PAGE_SIZE));
    return `/api/people?${params.toString()}`;
  }, [debouncedQ, sector, city, stage, savedOnly, page]);

  const matchesInitialQuery =
    debouncedQ === initialQ &&
    sector === initialSector &&
    city === initialCity &&
    stage === initialStage &&
    savedOnly === initialSaved &&
    page === initialPage;

  const { data, error, isLoading, mutate } = useSWR<PeoplePageResponse>(
    queryUrl,
    fetchPeople,
    {
      fallbackData: matchesInitialQuery ? initialData : undefined,
      dedupingInterval: 2000,
      revalidateOnFocus: false,
    }
  );

  const filterOptions = data?.filters ?? initialData.filters;
  const hasFilters =
    Boolean(debouncedQ) ||
    sector !== "all" ||
    city !== "all" ||
    stage !== "all" ||
    savedOnly;

  function clearAllFilters() {
    prevSearchRef.current = "";
    setSearchInput("");
    setDebouncedQ("");
    setSector("all");
    setCity("all");
    setStage("all");
    setSavedOnly(false);
    setPage(1);
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href="/"
            className="mb-2 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to dashboard
          </Link>
          <h1 className="text-3xl font-semibold tracking-tight">
            Ranked founders
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Founders ranked by warm-path overlap (college, past companies,
            skills, interests, city, sector) and a minor similarity boost.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {data && data.hasProfileFacts && (
            <Badge variant="secondary" className="tabular-nums">
              {data.total} {data.total === 1 ? "match" : "matches"}
            </Badge>
          )}
          <Button variant="outline" size="sm" asChild>
            <Link href="/onboarding">Edit background</Link>
          </Button>
        </div>
      </div>

      {data && !data.hasProfileFacts && (
        <Card className="border-primary/30 bg-accent/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Sparkles className="h-4 w-4 text-primary" />
              Add your background facts to unlock founder ranking
            </CardTitle>
            <CardDescription>
              We rank startup founders against your extracted college, past
              companies, skills, and interests. Upload a CV, fill the form, or
              load the demo profile first.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <Link href="/onboarding">Go to onboarding</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="pt-6">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="relative sm:col-span-2 lg:col-span-1">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-muted-foreground" />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search founder, startup, role..."
                className="pl-9"
                aria-label="Search founders"
              />
            </div>

            <select
              value={sector}
              onChange={(e) => {
                setSector(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by sector"
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
            >
              <option value="all">All sectors</option>
              {filterOptions.sectors.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>

            <select
              value={city}
              onChange={(e) => {
                setCity(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by city"
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
            >
              <option value="all">All cities</option>
              {filterOptions.cities.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>

            <select
              value={stage}
              onChange={(e) => {
                setStage(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by stage"
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
            >
              <option value="all">All stages</option>
              {filterOptions.stages.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>

            <Button
              type="button"
              variant={savedOnly ? "secondary" : "outline"}
              aria-pressed={savedOnly}
              onClick={() => {
                setSavedOnly((prev) => !prev);
                setPage(1);
              }}
              className="w-full justify-center"
            >
              <Bookmark
                className={savedOnly ? "h-4 w-4 fill-current" : "h-4 w-4"}
              />
              Saved
            </Button>
          </div>

          {hasFilters && (
            <div className="mt-3 flex justify-end">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={clearAllFilters}
              >
                Clear filters
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>Failed to load ranked founders.</span>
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

      {isLoading && !data && (
        <div className="grid gap-4 md:grid-cols-2">
          {Array.from({ length: 6 }).map((_, idx) => (
            <Card key={idx}>
              <CardHeader className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <Skeleton className="h-10 w-10 rounded-full" />
                    <div className="space-y-1.5">
                      <Skeleton className="h-4 w-36" />
                      <Skeleton className="h-3 w-48" />
                    </div>
                  </div>
                  <Skeleton className="h-12 w-12 rounded-full" />
                </div>
              </CardHeader>
              <CardContent className="space-y-2">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-3/4" />
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {data && data.hasProfileFacts && data.items.length === 0 && (
        <Card>
          <CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
            <p className="text-sm font-medium text-foreground">
              {savedOnly
                ? "No saved founders yet. Star founders from a profile or list view to see them here."
                : "No founders match your current search or filters."}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={clearAllFilters}
            >
              {savedOnly ? "Browse all founders" : "Reset filters"}
            </Button>
          </CardContent>
        </Card>
      )}

      {data && data.items.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          {data.items.map((person) => {
            const topReasons = person.reasons.slice(0, 2);
            const emailBadge = formatEmailBadge(person.emailStatus);

            return (
              <Card key={person.founderId} className="flex flex-col">
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div
                        aria-hidden="true"
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary"
                      >
                        {getInitials(person.name)}
                      </div>
                      <div className="space-y-1">
                        <CardTitle className="text-base">
                          <Link
                            href={
                              filterQueryString
                                ? `/people/${person.founderId}?${filterQueryString}`
                                : `/people/${person.founderId}`
                            }
                            className="hover:text-primary hover:underline"
                          >
                            {person.name}
                          </Link>
                        </CardTitle>
                        <CardDescription>
                          {person.role ? `${person.role} · ` : ""}
                          <span className="font-medium text-foreground">
                            {person.startupName}
                          </span>
                        </CardDescription>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {person.sector && (
                            <Badge variant="outline" className="text-[11px]">
                              {person.sector}
                            </Badge>
                          )}
                          {person.city && (
                            <Badge variant="outline" className="text-[11px]">
                              {person.city}
                            </Badge>
                          )}
                          {person.stage && (
                            <Badge variant="outline" className="text-[11px]">
                              {person.stage}
                            </Badge>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-col items-center gap-1">
                      <ScoreRing score={person.score} />
                      <span className="text-[11px] font-medium text-muted-foreground">
                        {matchLabel(person.score)}
                      </span>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="mt-auto space-y-3 pt-0">
                  <div className="space-y-1 text-xs">
                    {topReasons.length > 0 ? (
                      topReasons.map((reason, idx) => (
                        <p
                          key={`${reason.kind}-${idx}`}
                          className="text-foreground"
                        >
                          • {reason.text}
                        </p>
                      ))
                    ) : (
                      <p className="text-muted-foreground">
                        • Ranked by general profile similarity
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={emailBadge.variant} className="text-[11px]">
                        {emailBadge.label}
                      </Badge>
                      {person.isSaved && (
                        <Badge variant="outline" className="text-[11px]">
                          Saved
                        </Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <WhyMatchPopover
                        founderName={person.name}
                        score={person.score}
                        reasons={person.reasons}
                        breakdown={person.breakdown}
                      />
                      <Button variant="ghost" size="sm" asChild>
                        <Link
                          href={
                            filterQueryString
                              ? `/people/${person.founderId}?${filterQueryString}`
                              : `/people/${person.founderId}`
                          }
                        >
                          View profile
                        </Link>
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {data && data.total > data.pageSize && (
        <div className="flex items-center justify-between border-t pt-4">
          <p className="text-xs text-muted-foreground tabular-nums">
            Page {data.page} of {totalPages} ({data.total} total)
          </p>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft className="h-4 w-4" />
              Previous
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
