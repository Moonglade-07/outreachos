"use client";

import * as React from "react";
import { Check, CheckCircle2, Pencil, Plus, X } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import type { FactType } from "@/db/schema";
import type { ExtractedFact } from "@/lib/extract";
import { buildInterestSuggestions } from "@/lib/interests";

export const REVIEW_FACT_TYPES = [
  "education",
  "company",
  "skill",
  "interest",
  "project",
] as const;
export type ReviewFactType = Exclude<FactType, "coursework">;

interface FactReviewProps {
  facts: ExtractedFact[];
  onFactsChange: (nextFacts: ExtractedFact[]) => void;
  startupSectors?: string[];
  onSaved?: (savedCount: number) => void;
  extractionMethod?: "ollama" | "heuristic" | null;
  extractionDurationMs?: number | null;
}

const GROUP_META: Record<
  ReviewFactType,
  { label: string; placeholder: string }
> = {
  education: {
    label: "Education",
    placeholder: "Add college or degree (e.g. IIT Bombay)",
  },
  company: {
    label: "Past Companies",
    placeholder: "Add internship or company (e.g. Flipkart)",
  },
  skill: {
    label: "Skills",
    placeholder: "Add skill (e.g. Python, TypeScript)",
  },
  interest: {
    label: "Interests & Goals",
    placeholder: "Add domain interest (e.g. voice AI, fintech)",
  },
  project: {
    label: "Projects",
    placeholder: "Add project you built",
  },
};

export function FactReview({
  facts,
  onFactsChange,
  startupSectors = [],
  onSaved,
  extractionMethod = null,
  extractionDurationMs = null,
}: FactReviewProps) {
  const { toast } = useToast();
  const extractedSkills = React.useMemo(
    () => facts.filter((f) => f.type === "skill").map((f) => f.value),
    [facts]
  );

  const interestSuggestions = React.useMemo(
    () => buildInterestSuggestions(startupSectors, extractedSkills),
    [startupSectors, extractedSkills]
  );

  const selectedInterestSet = React.useMemo(
    () =>
      new Set(
        facts
          .filter((f) => f.type === "interest")
          .map((f) => f.value.trim().toLowerCase())
      ),
    [facts]
  );

  function handleQuickPickInterest(option: string) {
    if (selectedInterestSet.has(option.toLowerCase())) {
      return;
    }
    setSavedNotice(null);
    onFactsChange([
      ...facts,
      {
        type: "interest",
        value: option,
        source_snippet: "selected by user",
      },
    ]);
  }
  const [editingIndex, setEditingIndex] = React.useState<number | null>(null);
  const [editingValue, setEditingValue] = React.useState("");
  const [newValues, setNewValues] = React.useState<
    Record<ReviewFactType, string>
  >({
    education: "",
    company: "",
    skill: "",
    interest: "",
    project: "",
  });
  const [hoveredSource, setHoveredSource] = React.useState<string | null>(null);
  const [isSaving, setIsSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [savedNotice, setSavedNotice] = React.useState<string | null>(null);

  function handleRemove(targetIndex: number) {
    setSavedNotice(null);
    if (editingIndex === targetIndex) {
      setEditingIndex(null);
      setEditingValue("");
    }
    onFactsChange(facts.filter((_, idx) => idx !== targetIndex));
  }

  function startEdit(targetIndex: number, currentValue: string) {
    setSavedNotice(null);
    setEditingIndex(targetIndex);
    setEditingValue(currentValue);
  }

  function commitEdit(targetIndex: number) {
    const trimmed = editingValue.trim();
    if (!trimmed) {
      handleRemove(targetIndex);
      return;
    }

    onFactsChange(
      facts.map((fact, idx) =>
        idx === targetIndex ? { ...fact, value: trimmed } : fact
      )
    );
    setEditingIndex(null);
    setEditingValue("");
    setSavedNotice(null);
  }

  function handleAdd(type: ReviewFactType) {
    const raw = newValues[type].trim();
    if (!raw) return;

    const duplicate = facts.some(
      (f) => f.type === type && f.value.toLowerCase() === raw.toLowerCase()
    );
    if (duplicate) {
      setNewValues((prev) => ({ ...prev, [type]: "" }));
      return;
    }

    onFactsChange([
      ...facts,
      {
        type,
        value: raw,
        source_snippet: `Added manually: ${raw}`,
      },
    ]);
    setNewValues((prev) => ({ ...prev, [type]: "" }));
    setSavedNotice(null);
  }

  async function handleConfirmSave() {
    setSaveError(null);
    setSavedNotice(null);
    setIsSaving(true);

    try {
      const response = await fetch("/api/facts", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ facts }),
      });

      const data = (await response.json()) as {
        savedCount?: number;
        facts?: ExtractedFact[];
        error?: string;
      };

      if (!response.ok) {
        const msg = data.error ?? "Failed to save your facts.";
        setSaveError(msg);
        toast({
          variant: "error",
          title: "Could not save profile",
          description: msg,
        });
        return;
      }

      if (data.facts) {
        onFactsChange(data.facts);
      }

      const count = data.savedCount ?? facts.length;
      const notice = `Saved ${count} verified fact${count === 1 ? "" : "s"} to your profile.`;
      setSavedNotice(notice);
      toast({
        variant: "success",
        title: "Profile saved",
        description: notice,
      });
      onSaved?.(count);
    } catch {
      const msg = "Network error while saving facts. Please try again.";
      setSaveError(msg);
      toast({
        variant: "error",
        title: "Save failed",
        description: msg,
      });
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Step 2: Review your extracted facts</CardTitle>
            <CardDescription>
              Edit, remove, or add chips below. Hover any fact chip to inspect
              its verbatim source snippet.
            </CardDescription>
            {extractionMethod && (
              <p className="mt-1.5 text-xs text-muted-foreground">
                {extractionMethod === "ollama"
                  ? "Extracted with the AI model"
                  : "Extracted with rules because the AI model was unavailable or slow"}
                {typeof extractionDurationMs === "number" && extractionDurationMs > 0
                  ? ` (${(extractionDurationMs / 1000).toFixed(1)}s)`
                  : ""}
              </p>
            )}
          </div>
          <Button
            type="button"
            onClick={() => void handleConfirmSave()}
            disabled={isSaving || facts.length === 0}
          >
            <Check className="h-4 w-4" />
            {isSaving ? "Saving..." : "Looks good"}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {facts.length === 0 ? (
          <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
            No facts yet. Upload your PDF resume or fill the form above — or add
            facts manually in any group below.
          </div>
        ) : null}

        <div className="space-y-4">
          {REVIEW_FACT_TYPES.map((type) => {
            const indexedItems = facts
              .map((fact, index) => ({ fact, index }))
              .filter((item) => item.fact.type === type);
            const meta = GROUP_META[type];

            return (
              <div key={type} className="space-y-2 rounded-lg border p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {meta.label}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {indexedItems.length}
                  </span>
                </div>

                {indexedItems.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {indexedItems.map(({ fact, index }) =>
                      editingIndex === index ? (
                        <form
                          key={`${fact.type}-${index}`}
                          onSubmit={(e) => {
                            e.preventDefault();
                            commitEdit(index);
                          }}
                          className="flex items-center gap-1.5"
                        >
                          <Input
                            value={editingValue}
                            onChange={(e) => setEditingValue(e.target.value)}
                            className="h-7 w-52 text-xs"
                            autoFocus
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                setEditingIndex(null);
                                setEditingValue("");
                              }
                            }}
                          />
                          <Button type="submit" size="sm" className="h-7 px-2">
                            Save
                          </Button>
                        </form>
                      ) : (
                        <Tooltip
                          key={`${fact.type}-${fact.value}-${index}`}
                          content={`Source: "${fact.source_snippet}"`}
                        >
                          <Badge
                            variant="secondary"
                            onMouseEnter={() =>
                              setHoveredSource(fact.source_snippet)
                            }
                            onMouseLeave={() => setHoveredSource(null)}
                            className="group inline-flex items-center gap-1.5 py-1 pl-2.5 pr-1.5 text-xs font-normal"
                          >
                            <button
                              type="button"
                              onClick={() => startEdit(index, fact.value)}
                              className="inline-flex items-center gap-1 rounded-sm text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              aria-label={`Edit ${fact.value}`}
                            >
                              <span>{fact.value}</span>
                              <Pencil className="h-3 w-3 opacity-50 group-hover:opacity-100" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemove(index)}
                              className="rounded-sm p-0.5 text-muted-foreground hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              aria-label={`Remove ${fact.value}`}
                            >
                              <X className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </Badge>
                        </Tooltip>
                      )
                    )}
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAdd(type);
                  }}
                  className="flex gap-2 pt-1"
                >
                  <Input
                    value={newValues[type]}
                    onChange={(e) =>
                      setNewValues((prev) => ({
                        ...prev,
                        [type]: e.target.value,
                      }))
                    }
                    placeholder={meta.placeholder}
                    className="h-8 text-xs"
                    aria-label={meta.placeholder}
                  />
                  <Button
                    type="submit"
                    variant="outline"
                    size="sm"
                    className="h-8 shrink-0"
                    disabled={!newValues[type].trim()}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </Button>
                </form>

                {type === "interest" && interestSuggestions.length > 0 && (
                  <div className="space-y-1.5 pt-2">
                    <p className="text-xs text-muted-foreground">
                      Quick-pick interests (matched to your skills first):
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {interestSuggestions.map((option) => {
                        const isSelected = selectedInterestSet.has(
                          option.toLowerCase()
                        );
                        return (
                          <button
                            key={option}
                            type="button"
                            disabled={isSelected}
                            onClick={() => handleQuickPickInterest(option)}
                            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                              isSelected
                                ? "border-primary/40 bg-accent text-muted-foreground opacity-70"
                                : "border-border bg-background hover:border-primary/60 hover:bg-accent"
                            }`}
                          >
                            {isSelected ? (
                              <Check className="h-3 w-3" />
                            ) : (
                              <Plus className="h-3 w-3" />
                            )}
                            <span>{option}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="min-h-[20px] text-xs text-muted-foreground">
          {hoveredSource ? (
            <span>
              Source snippet:{" "}
              <span className="font-mono text-foreground">
                &ldquo;{hoveredSource}&rdquo;
              </span>
            </span>
          ) : (
            <span>Tip: Hover any fact chip to inspect its source snippet.</span>
          )}
        </div>

        {saveError && (
          <div
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
          >
            {saveError}
          </div>
        )}

        {savedNotice && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/30 bg-accent/50 p-3.5 text-sm">
            <div className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="h-4 w-4 text-primary" />
              <span>{savedNotice}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" asChild>
                <Link href="/people">View ranked founders</Link>
              </Button>
              <Button variant="outline" size="sm" asChild>
                <Link href="/">Return to dashboard</Link>
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
