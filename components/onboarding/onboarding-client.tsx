"use client";

import * as React from "react";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  FileText,
  FileUp,
  Sparkles,
} from "lucide-react";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { FactReview } from "@/components/onboarding/fact-review";
import type { ExtractedFact } from "@/lib/extract";

const MAX_PDF_BYTES = 5 * 1024 * 1024;

export interface OnboardingClientProps {
  hasSession: boolean;
  initialFacts: ExtractedFact[];
  startupSectors: string[];
}

interface FormValues {
  education: string;
  pastCompanies: string;
  skills: string;
  interests: string;
  lookingFor: string;
  proudProject: string;
  whyStartups: string;
}

const INITIAL_FORM_VALUES: FormValues = {
  education: "",
  pastCompanies: "",
  skills: "",
  interests: "",
  lookingFor: "",
  proudProject: "",
  whyStartups: "",
};

export function OnboardingClient({
  hasSession,
  initialFacts,
  startupSectors,
}: OnboardingClientProps) {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = React.useState<"upload" | "form">("upload");
  const [facts, setFacts] = React.useState<ExtractedFact[]>(initialFacts);
  const [isDragging, setIsDragging] = React.useState(false);
  const [selectedFileName, setSelectedFileName] = React.useState<string | null>(
    null
  );
  const [isProcessing, setIsProcessing] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);
  const [extractionMethod, setExtractionMethod] = React.useState<
    "ollama" | "heuristic" | null
  >(null);
  const [extractionDurationMs, setExtractionDurationMs] = React.useState<
    number | null
  >(null);
  const [formValues, setFormValues] =
    React.useState<FormValues>(INITIAL_FORM_VALUES);
  const [demoProfileLoaded, setDemoProfileLoaded] = React.useState(false);
  const [loadingDemoActivity, setLoadingDemoActivity] = React.useState(false);
  const [demoActivityCount, setDemoActivityCount] = React.useState<number | null>(
    null
  );
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (!hasSession) {
      void fetch("/api/session", { method: "POST" }).catch(() => {
        // Session will also be created automatically on form/upload submit.
      });
    }
  }, [hasSession]);

  async function handlePdfUpload(file: File) {
    setErrorMessage(null);
    setStatusMessage(null);

    const isPdf =
      file.type === "application/pdf" ||
      file.name.toLowerCase().endsWith(".pdf");
    if (!isPdf) {
      setErrorMessage("Only PDF files (.pdf) are supported.");
      return;
    }

    if (file.size === 0) {
      setErrorMessage("The selected PDF file is empty.");
      return;
    }

    if (file.size > MAX_PDF_BYTES) {
      setErrorMessage("PDF exceeds the 5 MB limit.");
      return;
    }

    setSelectedFileName(file.name);
    setIsProcessing(true);

    try {
      const body = new FormData();
      body.append("file", file);

      const response = await fetch("/api/onboarding/upload", {
        method: "POST",
        body,
      });
      const data = (await response.json()) as {
        facts?: ExtractedFact[];
        error?: string;
        method?: "ollama" | "heuristic" | "empty";
        durationMs?: number;
        totalPages?: number;
      };

      if (!response.ok) {
        const msg = data.error ?? "Failed to extract facts from this PDF.";
        setErrorMessage(msg);
        toast({ variant: "error", title: "CV extraction failed", description: msg });
        return;
      }

      const extracted = data.facts ?? [];
      setFacts(extracted);
      setExtractionMethod(
        data.method === "ollama" || data.method === "heuristic"
          ? data.method
          : null
      );
      setExtractionDurationMs(
        typeof data.durationMs === "number" ? data.durationMs : null
      );

      if (extracted.length === 0) {
        setStatusMessage(
          "No structured facts were recognized from this PDF. Try filling in the Form tab or adding facts manually."
        );
      } else {
        const engineLabel =
          data.method === "ollama"
            ? "local model"
            : "offline heuristic extractor";
        const msg = `Extracted ${extracted.length} facts across ${data.totalPages ?? 1} page(s) using ${engineLabel}. Your PDF was not stored.`;
        setStatusMessage(msg);
        toast({ variant: "success", title: "CV extracted", description: `${extracted.length} facts ready to review.` });
      }
    } catch {
      const msg = "Could not reach the server while reading your PDF. Please try again.";
      setErrorMessage(msg);
      toast({ variant: "error", title: "Upload error", description: msg });
    } finally {
      setIsProcessing(false);
    }
  }

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) {
      void handlePdfUpload(file);
    }
    event.target.value = "";
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void handlePdfUpload(file);
    }
  }

  async function handleFormSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    setIsProcessing(true);

    try {
      const response = await fetch("/api/onboarding/form", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formValues),
      });
      const data = (await response.json()) as {
        facts?: ExtractedFact[];
        error?: string;
      };

      if (!response.ok) {
        setErrorMessage(data.error ?? "Could not process form details.");
        return;
      }

      const extracted = data.facts ?? [];
      setFacts(extracted);
      setExtractionMethod(null);
      setExtractionDurationMs(null);
      setStatusMessage(
        `Prepared ${extracted.length} facts from your profile answers.`
      );
    } catch {
      setErrorMessage("Network error while submitting your profile form.");
    } finally {
      setIsProcessing(false);
    }
  }

  function updateField<K extends keyof FormValues>(key: K, value: string) {
    setFormValues((prev) => ({ ...prev, [key]: value }));
  }

  async function handleLoadDemo() {
    setErrorMessage(null);
    setStatusMessage(null);
    setIsProcessing(true);

    try {
      const response = await fetch("/api/onboarding/demo", {
        method: "POST",
      });
      const data = (await response.json()) as {
        facts?: ExtractedFact[];
        error?: string;
      };

      if (!response.ok) {
        const msg = data.error ?? "Failed to load demo profile.";
        setErrorMessage(msg);
        toast({ variant: "error", title: "Demo load failed", description: msg });
        return;
      }

      const loaded = data.facts ?? [];
      setFacts(loaded);
      setExtractionMethod(null);
      setExtractionDurationMs(null);
      setDemoProfileLoaded(true);
      setDemoActivityCount(null);
      setStatusMessage(
        `Loaded demo IIT Bombay student profile with ${loaded.length} verified facts.`
      );
      toast({
        variant: "success",
        title: "Demo profile loaded",
        description: `${loaded.length} verified facts added.`,
      });
    } catch {
      const msg = "Could not load demo profile. Please try again.";
      setErrorMessage(msg);
      toast({ variant: "error", title: "Demo load failed", description: msg });
    } finally {
      setIsProcessing(false);
    }
  }

  async function handleLoadDemoActivity() {
    setErrorMessage(null);
    setLoadingDemoActivity(true);

    try {
      const response = await fetch("/api/outreach/demo", { method: "POST" });
      const data = (await response.json().catch(() => null)) as {
        insertedCount?: number;
        items?: unknown[];
        error?: string;
      } | null;

      if (!response.ok) {
        const msg = data?.error ?? "Failed to load demo activity.";
        setErrorMessage(msg);
        toast({ variant: "error", title: "Demo activity error", description: msg });
        return;
      }

      const count = data?.insertedCount ?? data?.items?.length ?? 6;
      setDemoActivityCount(count);
      toast({
        variant: "success",
        title: "Demo tracker populated",
        description: `${count} sample outreach entries loaded.`,
      });
    } catch {
      const msg = "Could not load demo activity. Please try again.";
      setErrorMessage(msg);
      toast({ variant: "error", title: "Demo activity error", description: msg });
    } finally {
      setLoadingDemoActivity(false);
    }
  }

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
            Your background
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Upload your CV (PDF, max 5 MB) or answer quick questions. We only
            keep structured, verifiable facts — never the uploaded file.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => void handleLoadDemo()}
          disabled={isProcessing}
        >
          <Sparkles className="h-4 w-4" />
          Try demo profile
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Step 1: Add your background</CardTitle>
          <CardDescription>
            Choose PDF upload for automatic extraction or fill out the short
            profile form directly.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs
            value={activeTab}
            onValueChange={(next) => {
              setActiveTab(next as "upload" | "form");
              setErrorMessage(null);
            }}
          >
            <TabsList className="grid w-full max-w-sm grid-cols-2">
              <TabsTrigger value="upload">Upload CV (PDF)</TabsTrigger>
              <TabsTrigger value="form">Fill form</TabsTrigger>
            </TabsList>

            <TabsContent value="upload">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-10 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                  isDragging
                    ? "border-primary bg-accent/60"
                    : "border-border hover:border-primary/60 hover:bg-accent/30"
                }`}
              >
                <FileUp className="mb-3 h-9 w-9 text-muted-foreground" />
                <p className="text-sm font-medium">
                  Drop your resume PDF here, or click to browse
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  PDF only, up to 5 MB. Processed in memory and never stored.
                </p>
                {selectedFileName && (
                  <Badge variant="secondary" className="mt-3 gap-1.5">
                    <FileText className="h-3.5 w-3.5" />
                    {selectedFileName}
                  </Badge>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={handleFileChange}
                  className="hidden"
                  aria-label="Upload PDF resume"
                />
              </div>
            </TabsContent>

            <TabsContent value="form">
              <form onSubmit={handleFormSubmit} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="education"
                      className="text-sm font-medium leading-none"
                    >
                      Education
                    </label>
                    <Input
                      id="education"
                      placeholder="e.g. B.Tech Computer Science, IIT Bombay"
                      value={formValues.education}
                      onChange={(e) => updateField("education", e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="pastCompanies"
                      className="text-sm font-medium leading-none"
                    >
                      Past companies / internships
                    </label>
                    <Input
                      id="pastCompanies"
                      placeholder="e.g. Flipkart, Setu"
                      value={formValues.pastCompanies}
                      onChange={(e) =>
                        updateField("pastCompanies", e.target.value)
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="skills"
                      className="text-sm font-medium leading-none"
                    >
                      Skills (comma-separated)
                    </label>
                    <Input
                      id="skills"
                      placeholder="e.g. Python, TypeScript, Next.js, FastAPI"
                      value={formValues.skills}
                      onChange={(e) => updateField("skills", e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="interests"
                      className="text-sm font-medium leading-none"
                    >
                      Interests (comma-separated)
                    </label>
                    <Input
                      id="interests"
                      placeholder="e.g. voice AI, fintech, developer tools"
                      value={formValues.interests}
                      onChange={(e) => updateField("interests", e.target.value)}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="lookingFor"
                    className="text-sm font-medium leading-none"
                  >
                    1. What are you looking for?
                  </label>
                  <Textarea
                    id="lookingFor"
                    placeholder="e.g. Summer backend/AI engineering internship at a seed-to-Series B Indian startup"
                    value={formValues.lookingFor}
                    onChange={(e) => updateField("lookingFor", e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="proudProject"
                    className="text-sm font-medium leading-none"
                  >
                    2. A project you&apos;re proud of
                  </label>
                  <Textarea
                    id="proudProject"
                    placeholder="e.g. Built a low-latency Hindi voice bot handling 200 concurrent WebSocket calls"
                    value={formValues.proudProject}
                    onChange={(e) => updateField("proudProject", e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="whyStartups"
                    className="text-sm font-medium leading-none"
                  >
                    3. Why startups?
                  </label>
                  <Textarea
                    id="whyStartups"
                    placeholder="e.g. Want direct product ownership, fast shipping cycles, and mentorship from technical founders"
                    value={formValues.whyStartups}
                    onChange={(e) => updateField("whyStartups", e.target.value)}
                  />
                </div>

                <div className="flex justify-end">
                  <Button type="submit" disabled={isProcessing}>
                    {isProcessing ? "Extracting..." : "Extract Facts"}
                  </Button>
                </div>
              </form>
            </TabsContent>
          </Tabs>

          {isProcessing && (
            <div className="mt-6 space-y-3 rounded-lg border p-4">
              <p className="text-xs font-medium text-muted-foreground">
                Extracting structured facts in memory...
              </p>
              <Skeleton className="h-5 w-2/3" />
              <div className="flex flex-wrap gap-2">
                <Skeleton className="h-7 w-24" />
                <Skeleton className="h-7 w-32" />
                <Skeleton className="h-7 w-20" />
                <Skeleton className="h-7 w-28" />
              </div>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive"
            >
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{errorMessage}</span>
              </div>
              {activeTab === "upload" && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setActiveTab("form");
                    setErrorMessage(null);
                  }}
                >
                  Use form instead
                </Button>
              )}
            </div>
          )}

          {statusMessage && !isProcessing && (
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-accent/40 p-3 text-sm text-foreground">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />
                <span>
                  {statusMessage}
                  {demoActivityCount !== null
                    ? ` (${demoActivityCount} sample outreach entries loaded)`
                    : ""}
                </span>
              </div>

              {demoProfileLoaded && (
                <div className="flex flex-wrap items-center gap-2">
                  {demoActivityCount === null ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={loadingDemoActivity}
                      onClick={() => void handleLoadDemoActivity()}
                    >
                      {loadingDemoActivity
                        ? "Loading demo activity..."
                        : "Load demo activity"}
                    </Button>
                  ) : (
                    <Button size="sm" variant="secondary" asChild>
                      <Link href="/tracker">Open tracker</Link>
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {!isProcessing && (
        <FactReview
          facts={facts}
          onFactsChange={setFacts}
          startupSectors={startupSectors}
          extractionMethod={extractionMethod}
          extractionDurationMs={extractionDurationMs}
          onSaved={(count) =>
            setStatusMessage(
              `Profile updated with ${count} verified fact${count === 1 ? "" : "s"}.`
            )
          }
        />
      )}
    </div>
  );
}
