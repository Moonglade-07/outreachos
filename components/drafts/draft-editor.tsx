"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  MailCheck,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { checkDraft, splitIntoSentences } from "@/lib/claim-guard";
import {
  DRAFT_TONES,
  formatDraftBody,
  type ClaimCheckResult,
  type ClaimFlag,
  type DraftGenerationMethod,
  type DraftSentence,
  type DraftTone,
  type EvidenceRef,
  type StructuredDraft,
} from "@/lib/draft-types";

export interface InitialDraftData {
  draftId: number;
  subject: string;
  body: string;
  tone: DraftTone;
  method: DraftGenerationMethod;
  durationMs: number;
  noDirectOverlap: boolean;
  sentences: DraftSentence[];
  evidenceUsed: EvidenceRef[];
  flags: ClaimFlag[];
  fallbackReason?: string | null;
  status?: string;
}

interface DraftEditorClientProps {
  founderId: number;
  founderName: string;
  startupName: string;
  initialUserName: string;
  initialDraft: InitialDraftData | null;
  allEvidence: EvidenceRef[];
  baseAllowedNames: string[];
  noDirectOverlap: boolean;
  testRecipientConfigured: boolean;
  localModelAvailable: boolean;
  isFollowup?: boolean;
}

function buildClientAllowedNames(
  userName: string,
  founderName: string,
  startupName: string
): string[] {
  const names = new Set<string>();
  for (const raw of [userName, founderName, startupName]) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    names.add(trimmed);
    for (const part of trimmed.split(/\s+/)) {
      const cleaned = part.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, "");
      if (cleaned.length >= 2) {
        names.add(cleaned);
      }
    }
  }
  return Array.from(names);
}

function formatMethodLabel(method: DraftGenerationMethod): string {
  if (method === "ollama") return "AI model";
  if (method === "template (guard rejected model output)") {
    return "template (guard rejected model output)";
  }
  return "template";
}

function formatEvidenceTooltip(items: EvidenceRef[]): string {
  if (items.length === 0) {
    return "Neutral sentence (greeting, ask, or sign-off only — no profile claims).";
  }
  return items
    .map((item) => {
      if (item.side === "user") {
        return `From your profile: ${item.text}`;
      }
      if (item.side === "founder") {
        return `From their profile: ${item.text}`;
      }
      return `From ${item.kind.replace(/_/g, " ")}: ${item.text}`;
    })
    .join(" · ");
}

function findSentenceRange(
  bodyText: string,
  sentenceText: string
): { start: number; end: number } | null {
  const exactIndex = bodyText.indexOf(sentenceText);
  if (exactIndex >= 0) {
    return { start: exactIndex, end: exactIndex + sentenceText.length };
  }
  const lowerIndex = bodyText
    .toLowerCase()
    .indexOf(sentenceText.toLowerCase());
  if (lowerIndex >= 0) {
    return { start: lowerIndex, end: lowerIndex + sentenceText.length };
  }
  return null;
}

export function DraftEditorClient({
  founderId,
  founderName,
  startupName,
  initialUserName,
  initialDraft,
  allEvidence,
  baseAllowedNames,
  noDirectOverlap,
  testRecipientConfigured,
  localModelAvailable,
  isFollowup = false,
}: DraftEditorClientProps) {
  const { toast } = useToast();
  const [tone, setTone] = React.useState<DraftTone>(
    initialDraft?.tone ?? "casual"
  );
  const [userName, setUserName] = React.useState(initialUserName);
  const [savingName, setSavingName] = React.useState(false);
  const [nameFeedback, setNameFeedback] = React.useState<string | null>(null);

  const [draftId, setDraftId] = React.useState<number | null>(
    initialDraft?.draftId ?? null
  );
  const [subject, setSubject] = React.useState(initialDraft?.subject ?? "");
  const [body, setBody] = React.useState(initialDraft?.body ?? "");
  const [generatedSubject, setGeneratedSubject] = React.useState(
    initialDraft?.subject ?? ""
  );
  const [generatedBody, setGeneratedBody] = React.useState(
    initialDraft?.body ?? ""
  );
  const [generatedSentences, setGeneratedSentences] = React.useState<
    DraftSentence[]
  >(initialDraft?.sentences ?? []);
  const [evidenceUsed, setEvidenceUsed] = React.useState<EvidenceRef[]>(
    initialDraft?.evidenceUsed ?? []
  );
  const [method, setMethod] = React.useState<DraftGenerationMethod | null>(
    initialDraft?.method ?? null
  );
  const [durationMs, setDurationMs] = React.useState<number | null>(
    initialDraft?.durationMs ?? null
  );
  const [draftNoOverlap, setDraftNoOverlap] = React.useState<boolean>(
    initialDraft?.noDirectOverlap ?? noDirectOverlap
  );

  const [isStreaming, setIsStreaming] = React.useState(false);
  const [streamStatus, setStreamStatus] = React.useState<string>("");
  const [streamTokens, setStreamTokens] = React.useState<string>("");
  const [streamError, setStreamError] = React.useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = React.useState<number>(0);
  const [fallbackReason, setFallbackReason] = React.useState<string | null>(
    initialDraft?.fallbackReason ?? null
  );

  const [highlightedSentenceIndex, setHighlightedSentenceIndex] =
    React.useState<number | null>(null);
  const [sendAnyway, setSendAnyway] = React.useState(false);
  const [isSending, setIsSending] = React.useState(false);
  const [sendError, setSendError] = React.useState<string | null>(null);
  const [sendResult, setSendResult] = React.useState<{
    mode: string;
    recipient: string;
    prefixedSubject: string;
    outboxPath: string | null;
  } | null>(null);
  const [draftStatus, setDraftStatus] = React.useState<string>(
    initialDraft?.status ?? "draft"
  );

  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const sentenceRowRefs = React.useRef<Map<number, HTMLDivElement>>(new Map());
  const streamAbortRef = React.useRef<AbortController | null>(null);
  const autoTriggeredRef = React.useRef(false);

  const currentAllowedNames = React.useMemo(() => {
    const dynamicNames = buildClientAllowedNames(
      userName,
      founderName,
      startupName
    );
    return Array.from(new Set([...baseAllowedNames, ...dynamicNames]));
  }, [baseAllowedNames, userName, founderName, startupName]);

  const evidenceLookup = React.useMemo(() => {
    const map = new Map<string, EvidenceRef>();
    for (const item of allEvidence) map.set(item.id, item);
    for (const item of evidenceUsed) map.set(item.id, item);
    return map;
  }, [allEvidence, evidenceUsed]);

  const isEdited =
    generatedSentences.length === 0 ||
    body !== generatedBody ||
    subject !== generatedSubject;

  const computeCurrentCheck = React.useCallback((): ClaimCheckResult => {
    if (!body.trim() && generatedSentences.length === 0) {
      return { ok: true, flags: [] };
    }

    const guardOptions = {
      founderName,
      userName,
      startupName,
    };

    if (!isEdited && generatedSentences.length > 0) {
      const structured: StructuredDraft = {
        subject,
        sentences: generatedSentences,
      };
      return checkDraft(
        structured,
        Array.from(evidenceLookup.values()),
        currentAllowedNames,
        guardOptions
      );
    }

    return checkDraft(
      body,
      Array.from(evidenceLookup.values()),
      currentAllowedNames,
      guardOptions
    );
  }, [
    body,
    subject,
    isEdited,
    generatedSentences,
    evidenceLookup,
    currentAllowedNames,
    founderName,
    userName,
    startupName,
  ]);

  const [guardResult, setGuardResult] = React.useState<ClaimCheckResult>(() => {
    if (initialDraft) {
      return checkDraft(
        {
          subject: initialDraft.subject,
          sentences: initialDraft.sentences,
        },
        allEvidence,
        baseAllowedNames,
        {
          founderName,
          userName: initialUserName,
          startupName,
        }
      );
    }
    return { ok: true, flags: [] };
  });

  // Debounced client-side claim check (400ms on text edits)
  React.useEffect(() => {
    const timer = setTimeout(() => {
      setGuardResult(computeCurrentCheck());
    }, 400);
    return () => clearTimeout(timer);
  }, [computeCurrentCheck]);

  const activeSentencesForDisplay = React.useMemo(() => {
    if (!isEdited && generatedSentences.length > 0) {
      return generatedSentences;
    }
    return splitIntoSentences(body).map<DraftSentence>((text) => ({
      text,
      kind: "claim",
      evidence_ids: [],
    }));
  }, [body, isEdited, generatedSentences]);

  async function saveUserName(nextName: string) {
    const trimmed = nextName.trim();
    if (!trimmed) return;
    setSavingName(true);
    setNameFeedback(null);
    try {
      const res = await fetch("/api/session", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      if (!res.ok) {
        throw new Error("Could not save your name.");
      }
      setNameFeedback("Saved");
      toast({ variant: "success", title: "Sender name updated" });
    } catch {
      setNameFeedback("Could not save name");
      toast({ variant: "error", title: "Could not save sender name" });
    } finally {
      setSavingName(false);
    }
  }

  React.useEffect(() => {
    if (!isStreaming) {
      setElapsedSeconds(0);
      return;
    }
    const startMs = performance.now();
    setElapsedSeconds(0);
    const timer = setInterval(() => {
      setElapsedSeconds((performance.now() - startMs) / 1000);
    }, 200);
    return () => clearInterval(timer);
  }, [isStreaming]);

  const startGeneration = React.useCallback(
    async (
      requestedTone: DraftTone,
      requestedName: string,
      requestedMode: "template" | "ollama" = "template"
    ) => {
      streamAbortRef.current?.abort();
      const controller = new AbortController();
      streamAbortRef.current = controller;

      setIsStreaming(true);
      setStreamStatus(
        requestedMode === "ollama"
          ? isFollowup
            ? "Drafting follow-up with local AI model..."
            : "Running local AI model..."
          : isFollowup
            ? "Generating follow-up draft..."
            : "Generating template draft..."
      );
      setStreamTokens("");
      setStreamError(null);
      setFallbackReason(null);
      setHighlightedSentenceIndex(null);

      try {
        const response = await fetch("/api/drafts/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            founderId,
            tone: requestedTone,
            mode: requestedMode,
            followup: isFollowup,
            userName: requestedName.trim() || undefined,
          }),
        });

        if (!response.ok || !response.body) {
          const payload = (await response.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(payload?.error || "Draft stream failed.");
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        const handleBlock = (block: string) => {
          const lines = block.split(/\r?\n/);
          let eventName = "message";
          const dataLines: string[] = [];

          for (const line of lines) {
            if (line.startsWith("event:")) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              dataLines.push(line.slice(5).trim());
            }
          }

          const rawData = dataLines.join("\n");
          if (!rawData) return;

          const parsed = JSON.parse(rawData) as Record<string, unknown>;
          if (eventName === "status") {
            if (typeof parsed.message === "string") {
              setStreamStatus(parsed.message);
            }
            if (parsed.reset === true) {
              setStreamTokens("");
            }
          } else if (eventName === "token") {
            if (typeof parsed.token === "string") {
              setStreamTokens((prev) => prev + parsed.token);
            }
          } else if (eventName === "error") {
            throw new Error(
              typeof parsed.error === "string"
                ? parsed.error
                : "Generation error."
            );
          } else if (eventName === "final") {
            const finalDraft = parsed.draft as StructuredDraft;
            const formattedBody =
              typeof parsed.body === "string"
                ? parsed.body
                : formatDraftBody(finalDraft.sentences);
            const finalEvidence = (parsed.evidence_used ?? []) as EvidenceRef[];
            const finalMethod = parsed.method as DraftGenerationMethod;
            const finalFallbackReason =
              typeof parsed.fallbackReason === "string"
                ? parsed.fallbackReason
                : null;
            const finalDuration = Number(parsed.durationMs ?? 0);
            const finalNoOverlap = Boolean(parsed.noDirectOverlap);
            const finalFlags = (parsed.flags ?? []) as ClaimFlag[];

            setDraftId(Number(parsed.draftId));
            setDraftStatus("draft");
            setSendAnyway(false);
            setSendError(null);
            setSendResult(null);
            setSubject(finalDraft.subject);
            setBody(formattedBody);
            setGeneratedSubject(finalDraft.subject);
            setGeneratedBody(formattedBody);
            setGeneratedSentences(finalDraft.sentences);
            setEvidenceUsed(finalEvidence);
            setMethod(finalMethod);
            setFallbackReason(finalFallbackReason);
            setDurationMs(finalDuration);
            setDraftNoOverlap(finalNoOverlap);
            setGuardResult({
              ok: finalFlags.length === 0,
              flags: finalFlags,
            });
          }
        };

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const blocks = buffer.split("\n\n");
          buffer = blocks.pop() ?? "";
          for (const block of blocks) {
            if (block.trim()) handleBlock(block);
          }
        }

        if (buffer.trim()) {
          handleBlock(buffer);
        }
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        const msg =
          err instanceof Error ? err.message : "Could not generate draft.";
        setStreamError(msg);
        toast({
          variant: "error",
          title: "Draft generation failed",
          description: msg,
        });
      } finally {
        if (streamAbortRef.current === controller) {
          streamAbortRef.current = null;
          setIsStreaming(false);
          setStreamStatus("");
        }
      }
    },
    [founderId, isFollowup, toast]
  );

  React.useEffect(() => {
    if (!initialDraft && !autoTriggeredRef.current) {
      autoTriggeredRef.current = true;
      void startGeneration(tone, userName, "template");
    }
    return () => {
      streamAbortRef.current?.abort();
    };
  }, [initialDraft, startGeneration, tone, userName]);

  function handleSelectFlag(sentenceIndex: number) {
    setHighlightedSentenceIndex(sentenceIndex);

    const row = sentenceRowRefs.current.get(sentenceIndex);
    row?.scrollIntoView({ behavior: "smooth", block: "nearest" });

    if (sentenceIndex >= 0 && textareaRef.current) {
      const sentence = activeSentencesForDisplay[sentenceIndex];
      if (sentence) {
        const range = findSentenceRange(body, sentence.text);
        if (range) {
          textareaRef.current.focus();
          textareaRef.current.setSelectionRange(range.start, range.end);
        }
      }
    }
  }

  return (
    <div className="space-y-6">
      {/* e. Test mode banner */}
      <div
        role="note"
        className="flex items-center gap-2.5 rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground"
      >
        <ShieldCheck className="h-4 w-4 shrink-0 text-warning" />
        <span className="font-medium">
          Test mode: emails are only ever sent to you.
        </span>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* a. Left: Draft Editor & Controls */}
        <div className="space-y-4 lg:col-span-7">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-lg">
                    {isFollowup ? "Compose follow-up draft" : "Compose & edit draft"}
                  </CardTitle>
                  <CardDescription>
                    {isFollowup
                      ? "Short follow-up referencing only your original draft's evidence."
                      : draftNoOverlap
                        ? "No direct overlap — grounded strictly on topic facts."
                        : "Built from your top verified shared facts."}
                  </CardDescription>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {method && (
                    <Badge variant="secondary" className="text-xs">
                      {formatMethodLabel(method)}
                    </Badge>
                  )}
                  {durationMs !== null && (
                    <Badge variant="outline" className="tabular-nums text-xs">
                      {durationMs} ms
                    </Badge>
                  )}
                  {draftId && (
                    <Badge variant="outline" className="tabular-nums text-xs">
                      Draft #{draftId}
                    </Badge>
                  )}
                </div>
              </div>
            </CardHeader>

            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="your-name-input"
                    className="text-xs font-medium text-muted-foreground"
                  >
                    Your name (used in sign-off)
                  </label>
                  <div className="flex items-center gap-2">
                    <Input
                      id="your-name-input"
                      value={userName}
                      onChange={(e) => {
                        setUserName(e.target.value);
                        setNameFeedback(null);
                      }}
                      onBlur={() => void saveUserName(userName)}
                      placeholder="Your full name"
                    />
                    {savingName && (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />
                    )}
                  </div>
                  {nameFeedback && (
                    <p className="text-[11px] text-muted-foreground">
                      {nameFeedback}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-muted-foreground">
                    Tone
                  </span>
                  <div
                    role="group"
                    aria-label="Draft tone"
                    className="flex flex-wrap gap-1.5"
                  >
                    {DRAFT_TONES.map((option) => (
                      <Button
                        key={option}
                        type="button"
                        size="sm"
                        variant={tone === option ? "default" : "outline"}
                        onClick={() => setTone(option)}
                        aria-pressed={tone === option}
                        className="capitalize"
                      >
                        {option}
                      </Button>
                    ))}
                  </div>
                </div>
              </div>

              {isStreaming && (
                <div
                  role="status"
                  className="space-y-2 rounded-md border border-border bg-muted/60 p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 font-medium text-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                      {streamStatus || "Streaming draft..."} ·{" "}
                      <span className="tabular-nums">
                        {elapsedSeconds.toFixed(1)}s
                      </span>
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => streamAbortRef.current?.abort()}
                    >
                      Cancel
                    </Button>
                  </div>
                  {streamTokens && (
                    <pre className="max-h-24 overflow-y-auto whitespace-pre-wrap break-words rounded bg-background p-2 font-mono text-[11px] text-muted-foreground">
                      {streamTokens}
                    </pre>
                  )}
                </div>
              )}

              {fallbackReason && !isStreaming && (
                <div
                  role="status"
                  className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground"
                >
                  {fallbackReason}
                </div>
              )}

              {streamError && (
                <div
                  role="alert"
                  className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                >
                  {streamError}
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="draft-subject-input"
                  className="text-xs font-medium text-muted-foreground"
                >
                  Subject
                </label>
                <Input
                  id="draft-subject-input"
                  value={subject}
                  onChange={(e) => {
                    setSubject(e.target.value);
                    setHighlightedSentenceIndex(null);
                  }}
                  placeholder={`Quick note about ${startupName}`}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="draft-body-textarea"
                  className="text-xs font-medium text-muted-foreground"
                >
                  Email body
                </label>
                {isStreaming && !body ? (
                  <div
                    aria-label="Generating draft skeleton"
                    className="min-h-[260px] space-y-3 rounded-md border border-input bg-muted/20 p-4"
                  >
                    <Skeleton className="h-4 w-32" />
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-11/12" />
                    <Skeleton className="h-4 w-4/5" />
                    <Skeleton className="h-4 w-5/6" />
                    <Skeleton className="mt-4 h-4 w-24" />
                  </div>
                ) : (
                  <Textarea
                    ref={textareaRef}
                    id="draft-body-textarea"
                    value={body}
                    onChange={(e) => {
                      setBody(e.target.value);
                      setHighlightedSentenceIndex(null);
                    }}
                    rows={12}
                    className="min-h-[260px] font-sans leading-relaxed"
                    placeholder="Generated draft appears here..."
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isStreaming || isSending}
                    onClick={() =>
                      void startGeneration(tone, userName, "template")
                    }
                  >
                    <RefreshCw
                      className={
                        isStreaming ? "h-4 w-4 animate-spin" : "h-4 w-4"
                      }
                    />
                    Regenerate
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!localModelAvailable || isStreaming || isSending}
                    onClick={() =>
                      void startGeneration(tone, userName, "ollama")
                    }
                  >
                    <Sparkles className="h-4 w-4" />
                    Rewrite with AI (experimental, slow on CPU)
                  </Button>
                  {!localModelAvailable && (
                    <span className="text-xs text-muted-foreground">
                      Needs a local model
                    </span>
                  )}
                  <Button
                    type="button"
                    disabled={
                      isStreaming ||
                      isSending ||
                      !subject.trim() ||
                      !body.trim() ||
                      (!guardResult.ok && !sendAnyway)
                    }
                    onClick={async () => {
                      setIsSending(true);
                      setSendError(null);
                      setSendResult(null);
                      try {
                        const res = await fetch("/api/drafts/send", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            founderId,
                            draftId,
                            subject,
                            body,
                            sendAnyway,
                          }),
                        });
                        const payload = (await res.json().catch(() => null)) as
                          | {
                              ok?: boolean;
                              error?: string;
                              draftId?: number;
                              mode?: string;
                              recipient?: string;
                              prefixedSubject?: string;
                              outboxPath?: string | null;
                            }
                          | null;
                        if (!res.ok || !payload?.ok) {
                          throw new Error(
                            payload?.error || "Failed to send test email."
                          );
                        }
                        if (payload.draftId) {
                          setDraftId(payload.draftId);
                        }
                        setDraftStatus("sent_test");
                        setSendResult({
                          mode: payload.mode ?? "dryrun",
                          recipient: payload.recipient ?? "TEST_RECIPIENT",
                          prefixedSubject: payload.prefixedSubject ?? subject,
                          outboxPath: payload.outboxPath ?? null,
                        });
                        toast({
                          variant: "success",
                          title: "Test email recorded",
                          description: `Sent to ${payload.recipient ?? "your test address"} (${payload.mode ?? "dryrun"} mode).`,
                        });
                      } catch (err) {
                        const msg =
                          err instanceof Error
                            ? err.message
                            : "Failed to send test email.";
                        setSendError(msg);
                        toast({
                          variant: "error",
                          title: "Send failed",
                          description: msg,
                        });
                      } finally {
                        setIsSending(false);
                      }
                    }}
                  >
                    {isSending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                    Send test email
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {draftStatus === "sent_test" && (
                    <Badge variant="secondary">sent_test</Badge>
                  )}
                  <span>
                    {isEdited
                      ? "Manual edits checked against full fact registry."
                      : "Structured draft checked against cited evidence IDs."}
                  </span>
                </div>
              </div>

              {!guardResult.ok && (
                <label className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={sendAnyway}
                    onChange={(e) => setSendAnyway(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-primary"
                  />
                  <span>
                    Send anyway (I&apos;ve reviewed the flagged lines)
                  </span>
                </label>
              )}

              {!testRecipientConfigured && (
                <p className="text-xs text-warning">
                  TEST_RECIPIENT is not set in environment variables; sending will
                  refuse until configured.
                </p>
              )}

              {sendError && (
                <div
                  role="alert"
                  className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                >
                  {sendError}
                </div>
              )}

              {sendResult && (
                <div
                  role="status"
                  className="flex flex-col gap-1 rounded-md border border-success/40 bg-success/10 px-3 py-2.5 text-xs text-foreground"
                >
                  <div className="flex items-center gap-1.5 font-medium text-success">
                    <MailCheck className="h-4 w-4" />
                    Test email recorded ({sendResult.mode} mode) to{" "}
                    {sendResult.recipient}
                  </div>
                  <p className="text-muted-foreground">
                    Subject: {sendResult.prefixedSubject}
                  </p>
                  {sendResult.outboxPath && (
                    <p className="font-mono text-[11px] text-muted-foreground">
                      Saved .eml: {sendResult.outboxPath}
                    </p>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* c. Evidence view */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Sparkles className="h-4 w-4 text-primary" />
                Sentence evidence view
              </CardTitle>
              <CardDescription>
                {isEdited
                  ? "Live sentence split from your edited text. Hover a row to see verification details."
                  : "Hover any sentence to inspect its exact profile citations."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {activeSentencesForDisplay.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Generate or type a draft to inspect sentence citations.
                </p>
              ) : (
                activeSentencesForDisplay.map((sentence, idx) => {
                  const citedItems = sentence.evidence_ids
                    .map((id) => evidenceLookup.get(id))
                    .filter((item): item is EvidenceRef => Boolean(item));
                  const isHighlighted = highlightedSentenceIndex === idx;
                  const sentenceFlags = guardResult.flags.filter(
                    (flag) => flag.sentence_index === idx
                  );

                  return (
                    <Tooltip
                      key={`${idx}-${sentence.text.slice(0, 24)}`}
                      className="w-full"
                      content={
                        isEdited
                          ? `Checked against your full fact registry and allowed names (${founderName}, ${startupName}, ${userName}).`
                          : formatEvidenceTooltip(citedItems)
                      }
                    >
                      <div
                        ref={(el) => {
                          if (el) {
                            sentenceRowRefs.current.set(idx, el);
                          } else {
                            sentenceRowRefs.current.delete(idx);
                          }
                        }}
                        tabIndex={0}
                        className={`w-full rounded-md border p-3 text-sm transition-colors ${
                          isHighlighted
                            ? "border-warning bg-warning/15 ring-2 ring-warning/50"
                            : sentenceFlags.length > 0
                              ? "border-warning/60 bg-warning/10"
                              : "border-border bg-card"
                        }`}
                      >
                        <p className="whitespace-pre-line text-foreground">
                          {sentence.text}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <Badge
                            variant={
                              sentence.kind === "claim" ? "secondary" : "outline"
                            }
                            className="text-[11px]"
                          >
                            {isEdited ? `Sentence ${idx + 1}` : sentence.kind}
                          </Badge>
                          {citedItems.map((item) => (
                            <Badge
                              key={item.id}
                              variant="outline"
                              className="font-mono text-[11px]"
                            >
                              {item.id}
                            </Badge>
                          ))}
                          {sentenceFlags.map((flag, fIdx) => (
                            <Badge
                              key={fIdx}
                              variant="outline"
                              className="border-warning/60 bg-warning/15 text-[11px] text-warning"
                            >
                              {flag.type}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    </Tooltip>
                  );
                })
              )}
            </CardContent>
          </Card>
        </div>

        {/* b. Right: Verified against your facts */}
        <div className="space-y-4 lg:col-span-5">
          <Card
            className={
              guardResult.ok
                ? "border-success/40 bg-success/5"
                : "border-warning/50 bg-warning/10"
            }
          >
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                {guardResult.ok ? (
                  <CheckCircle2 className="h-5 w-5 text-success" />
                ) : (
                  <AlertTriangle className="h-5 w-5 text-warning" />
                )}
                Verified against your facts
              </CardTitle>
              <CardDescription>
                {guardResult.ok
                  ? "All claims are supported by your facts"
                  : `${guardResult.flags.length} ${
                      guardResult.flags.length === 1 ? "issue" : "issues"
                    } flagged in current draft text. Click a flag to highlight the sentence.`}
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-3">
              {guardResult.ok ? (
                <div className="rounded-md border border-success/30 bg-background px-3 py-2.5 text-sm font-medium text-success">
                  All claims are supported by your facts
                </div>
              ) : (
                <div className="space-y-2">
                  {guardResult.flags.map((flag, idx) => (
                    <button
                      key={`${flag.sentence_index}-${flag.type}-${idx}`}
                      type="button"
                      onClick={() => handleSelectFlag(flag.sentence_index)}
                      className="flex w-full flex-col items-start gap-1 rounded-md border border-warning/40 bg-background p-3 text-left text-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" className="text-[11px]">
                          {flag.sentence_index >= 0
                            ? `Sentence ${flag.sentence_index + 1}`
                            : "Subject"}
                        </Badge>
                        <span className="font-semibold text-warning">
                          {flag.type}
                        </span>
                      </div>
                      <p className="text-muted-foreground">{flag.detail}</p>
                    </button>
                  ))}
                </div>
              )}

              <div className="border-t pt-3">
                <p className="mb-2 text-xs font-medium text-muted-foreground">
                  Selected evidence items ({evidenceUsed.length})
                </p>
                {evidenceUsed.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No selected items yet.
                  </p>
                ) : (
                  <ul className="space-y-1.5 text-xs">
                    {evidenceUsed.map((item) => (
                      <li
                        key={item.id}
                        className="flex items-start justify-between gap-2 rounded border border-border bg-background px-2.5 py-1.5"
                      >
                        <span className="text-foreground">{item.text}</span>
                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                          {item.id}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
