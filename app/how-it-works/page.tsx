import {
  AlertTriangle,
  CheckCircle2,
  Mail,
  ShieldCheck,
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
import { checkDraft } from "@/lib/claim-guard";
import { buildTemplateDraft } from "@/lib/draft";
import type { EvidenceRef, StructuredDraft } from "@/lib/draft-types";
import type { EvidenceBundle } from "@/lib/evidence";
import {
  MATCHABLE_FACT_TYPES,
  MATCH_LABELS,
  MATCH_WEIGHTS,
  MAX_RAW_MATCH_SCORE,
} from "@/lib/match-config";

const FIXED_EVIDENCE: EvidenceRef[] = [
  { id: "u:1", side: "user", kind: "education", text: "IIT Bombay" },
  { id: "u:2", side: "user", kind: "company", text: "Flipkart" },
  { id: "u:3", side: "user", kind: "skill", text: "AI agents" },
  { id: "u:4", side: "user", kind: "interest", text: "voice AI" },
  { id: "f:2:education:0", side: "founder", kind: "education", text: "IIT Bombay" },
  { id: "f:2:past_company:0", side: "founder", kind: "past_company", text: "Google" },
  { id: "f:2:skill:0", side: "founder", kind: "skill", text: "AI agents" },
  { id: "s:1:sector", side: "startup", kind: "sector", text: "AI / Devtools" },
  {
    id: "s:1:why_good",
    side: "startup",
    kind: "why_good",
    text: "builds the integration tooling layer that lets AI agents use apps",
  },
];

const FIXED_ALLOWED_NAMES = [
  "Demo Student",
  "Demo",
  "Student",
  "Karan Vaidya",
  "Karan",
  "Vaidya",
  "Composio",
];

const FIXED_BUNDLE: EvidenceBundle = {
  user: { id: 1, name: "Demo Student" },
  founder: { id: 2, name: "Karan Vaidya", role: "Co-founder & CTO" },
  startup: {
    id: 1,
    name: "Composio",
    sector: "AI / Devtools",
    stage: "Series A",
    city: "Bengaluru",
  },
  items: FIXED_EVIDENCE,
  selectedItems: FIXED_EVIDENCE,
  shared: [
    {
      kind: "college",
      reason: "Both studied at IIT Bombay",
      weight: MATCH_WEIGHTS.same_college,
      userItem: FIXED_EVIDENCE[0]!,
      founderItem: FIXED_EVIDENCE[4]!,
    },
    {
      kind: "skill",
      reason: "You both list AI agents",
      weight: MATCH_WEIGHTS.skill_overlap,
      userItem: FIXED_EVIDENCE[2]!,
      founderItem: FIXED_EVIDENCE[6]!,
    },
  ],
  topicFacts: [],
  noDirectOverlap: false,
  allowedNames: FIXED_ALLOWED_NAMES,
};

const KNOWN_LIMITATIONS = [
  "Outbound TCP port 25 is blocked on typical local and cloud networks, so current founder email addresses are labelled as pattern guesses rather than live SMTP-verified mailboxes.",
  "Dataset coverage is curated to 10 seed-to-Series-B Indian startups and 18 founders to demonstrate verifiable ranking cleanly.",
  "Local 3B model generation on CPU is slow and prone to entity or person-attribution drift, so OutreachOS defaults to evidence-bound templates and runs Claim Guard on every draft and edit.",
  "Because outbound emails only ever deliver to your configured TEST_RECIPIENT (or .eml files under data/outbox), tracker statuses like Replied and Closed are updated manually.",
  "Matching compares canonicalized names, skills, and local MiniLM embeddings; nuanced experience outside extracted facts is not scored.",
];

export default function HowItWorksPage() {
  const generatedDemoDraft = buildTemplateDraft(
    FIXED_BUNDLE,
    "casual",
    "Demo Student"
  );
  const workedAcceptedSentence =
    generatedDemoDraft.sentences.find((s) => s.kind === "claim") ??
    generatedDemoDraft.sentences[1]!;

  const acceptedCheckDraft: StructuredDraft = {
    subject: generatedDemoDraft.subject,
    sentences: [
      generatedDemoDraft.sentences[0]!,
      workedAcceptedSentence,
    ],
  };

  const acceptedGuardResult = checkDraft(
    acceptedCheckDraft,
    FIXED_EVIDENCE,
    FIXED_ALLOWED_NAMES,
    {
      founderName: "Karan Vaidya",
      userName: "Demo Student",
      startupName: "Composio",
    }
  );

  const rejectedTestDraft: StructuredDraft = {
    subject: "Quick note about Composio",
    sentences: [
      { text: "Hi Karan,", kind: "neutral", evidence_ids: [] },
      {
        text: "I worked at Google.",
        kind: "claim",
        evidence_ids: ["f:2:past_company:0"],
      },
    ],
  };

  const rejectedGuardResult = checkDraft(
    rejectedTestDraft,
    FIXED_EVIDENCE,
    FIXED_ALLOWED_NAMES,
    {
      founderName: "Karan Vaidya",
      userName: "Demo Student",
      startupName: "Composio",
    }
  );

  const evidenceMap = new Map(FIXED_EVIDENCE.map((item) => [item.id, item]));
  const acceptedChips = workedAcceptedSentence.evidence_ids
    .map((id) => evidenceMap.get(id))
    .filter((item): item is EvidenceRef => Boolean(item));

  const scoreComponents = [
    {
      label: "Same college",
      weight: `+${MATCH_WEIGHTS.same_college}`,
      cap: MATCH_WEIGHTS.same_college,
      rule: "Canonical institution match (e.g. IITB / IIT Bombay).",
    },
    {
      label: "Same past company",
      weight: `+${MATCH_WEIGHTS.same_past_company}`,
      cap: MATCH_WEIGHTS.same_past_company,
      rule: "Normalized overlap between student experience and founder past companies.",
    },
    {
      label: "Skill overlap",
      weight: `+${MATCH_WEIGHTS.skill_overlap} each`,
      cap: MATCH_WEIGHTS.skill_overlap_cap,
      rule: "Case-insensitive normalized skill & project alias overlap.",
    },
    {
      label: "Interest overlap",
      weight: `+${MATCH_WEIGHTS.interest_overlap} each`,
      cap: MATCH_WEIGHTS.interest_overlap_cap,
      rule: "Shared stated founder and student topic interests.",
    },
    {
      label: "Same city",
      weight: `+${MATCH_WEIGHTS.same_city}`,
      cap: MATCH_WEIGHTS.same_city,
      rule: "Student profile mentions startup HQ city.",
    },
    {
      label: "Sector match",
      weight: `+${MATCH_WEIGHTS.sector_match}`,
      cap: MATCH_WEIGHTS.sector_match,
      rule: "Student interest matches startup sector tags.",
    },
    {
      label: "Semantic similarity",
      weight: `0–${MATCH_WEIGHTS.semantic_similarity_max}`,
      cap: MATCH_WEIGHTS.semantic_similarity_max,
      rule: "MiniLM cosine similarity (or lexical Jaccard fallback) scaled linearly.",
    },
  ];

  const emailSteps = [
    {
      step: "01",
      title: "Pattern generation",
      detail: "Builds candidates like first@, first.last@, flast@ from founder name and company domain.",
    },
    {
      step: "02",
      title: "MX lookup",
      detail: "Queries DNS MX records to confirm the startup domain accepts mail.",
    },
    {
      step: "03",
      title: "Catch-all test",
      detail: "Probes a random nonexistent local-part to detect catch-all servers before scoring.",
    },
    {
      step: "04",
      title: "SMTP RCPT TO probe",
      detail: "Connects over port 25 when reachable; caps confidence if server stays ambiguous.",
    },
    {
      step: "05",
      title: "Port-25 fallback",
      detail: "Marks result pattern_guess (~60 confidence) whenever outbound port 25 is blocked.",
    },
  ];

  return (
    <main className="mx-auto flex min-h-[calc(100vh-3.5rem)] max-w-5xl flex-col gap-8 px-6 py-10">
      <header className="space-y-2 border-b border-border pb-6">
        <Badge variant="secondary">Under the hood</Badge>
        <h1 className="text-3xl font-bold tracking-tight text-foreground">
          How OutreachOS works
        </h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Every score, claim check, and email confidence label comes straight
          from inspectable rules and code rather than opaque heuristics.
        </p>
      </header>

      {/* (a) End-to-end pipeline diagram */}
      <section aria-labelledby="pipeline-heading" className="space-y-4">
        <h2
          id="pipeline-heading"
          className="text-xl font-semibold tracking-tight text-foreground"
        >
          1. End-to-end pipeline
        </h2>

        <Card>
          <CardContent className="pt-6">
            <div className="grid gap-3 md:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr] md:items-center">
              {[
                {
                  num: "1",
                  title: "CV or Form Facts",
                  detail:
                    "In-memory PDF extraction + heuristic/LLM cleanup into verified snippets. Raw PDFs are discarded.",
                },
                {
                  num: "2",
                  title: "Ranked People",
                  detail:
                    "Warm-path rules + embeddings score all 18 founders and store exact explanations.",
                },
                {
                  num: "3",
                  title: "Draft + Claim Guard",
                  detail:
                    "Sentences cite u:/f:/s: IDs and pass side-aware entity, number, and flattery checks.",
                },
                {
                  num: "4",
                  title: "Tracker & Follow-ups",
                  detail:
                    "Test sends lock to TEST_RECIPIENT, schedule +5 day reminders, and log replies manually.",
                },
              ].map((stage, idx) => (
                <div key={stage.num} className="contents">
                  <div className="rounded-lg border border-border bg-muted/40 p-4">
                    <div className="mb-1 text-xs font-semibold text-primary">
                      Stage {stage.num}
                    </div>
                    <h3 className="text-sm font-semibold text-foreground">
                      {stage.title}
                    </h3>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {stage.detail}
                    </p>
                  </div>
                  {idx < 3 && (
                    <div
                      aria-hidden="true"
                      className="flex justify-center py-1 text-muted-foreground md:py-0"
                    >
                      <svg
                        width="24"
                        height="24"
                        viewBox="0 0 24 24"
                        fill="none"
                        className="rotate-90 md:rotate-0"
                      >
                        <path
                          d="M5 12h14m-4-4 4 4-4 4"
                          stroke="currentColor"
                          strokeWidth="1.75"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </section>

      {/* (b) Live worked examples computed directly via lib/draft + lib/claim-guard */}
      <section aria-labelledby="guard-examples-heading" className="space-y-4">
        <div className="space-y-1">
          <h2
            id="guard-examples-heading"
            className="text-xl font-semibold tracking-tight text-foreground"
          >
            2. Live claim-guard worked examples
          </h2>
          <p className="text-sm text-muted-foreground">
            Both results below are computed at render time by calling{" "}
            <code className="rounded bg-muted px-1 py-0.5 text-xs">
              buildTemplateDraft()
            </code>{" "}
            and{" "}
            <code className="rounded bg-muted px-1 py-0.5 text-xs">
              checkDraft()
            </code>{" "}
            on fixed inputs.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <Card className="border-success/40 bg-success/5">
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <CheckCircle2
                    className="h-4 w-4 text-success"
                    aria-hidden="true"
                  />
                  Accepted claim
                </CardTitle>
                <Badge
                  variant="outline"
                  className="border-success/50 text-success"
                >
                  {acceptedGuardResult.ok ? "ok: true (0 flags)" : "flagged"}
                </Badge>
              </div>
              <CardDescription>
                Shared demo-draft sentence verified against both user and
                founder evidence
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="rounded-md border border-border bg-card p-3 text-sm text-foreground">
                {workedAcceptedSentence.text}
              </p>
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-muted-foreground">
                  Cited evidence chips:
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {acceptedChips.map((chip) => (
                    <Badge
                      key={chip.id}
                      variant="secondary"
                      className="font-mono text-[11px]"
                    >
                      {chip.id}: {chip.text} ({chip.side})
                    </Badge>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-warning/50 bg-warning/5">
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <AlertTriangle
                    className="h-4 w-4 text-warning"
                    aria-hidden="true"
                  />
                  Rejected claim
                </CardTitle>
                <Badge
                  variant="outline"
                  className="border-warning/60 text-warning"
                >
                  {rejectedGuardResult.ok
                    ? "ok"
                    : `${rejectedGuardResult.flags.length} flag${
                        rejectedGuardResult.flags.length === 1 ? "" : "s"
                      }`}
                </Badge>
              </div>
              <CardDescription>
                First-person sentence citing a founder-only company (Google on
                Karan&apos;s profile)
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="rounded-md border border-border bg-card p-3 text-sm text-foreground">
                {rejectedTestDraft.sentences[1]!.text}
              </p>
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-muted-foreground">
                  Guard output:
                </p>
                {rejectedGuardResult.flags.map((flag, idx) => (
                  <div
                    key={`${flag.type}-${idx}`}
                    className="rounded-md border border-warning/40 bg-card p-2.5 text-xs"
                  >
                    <p className="font-semibold text-warning">{flag.type}</p>
                    <p className="mt-0.5 text-muted-foreground">{flag.detail}</p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* (c) Match score breakdown formula driven directly from lib/match-config.ts */}
      <section aria-labelledby="score-formula-heading" className="space-y-4">
        <div className="space-y-1">
          <h2
            id="score-formula-heading"
            className="text-xl font-semibold tracking-tight text-foreground"
          >
            3. Match score breakdown formula
          </h2>
          <p className="text-sm text-muted-foreground">
            Weights and thresholds imported live from{" "}
            <code className="rounded bg-muted px-1 py-0.5 text-xs">
              lib/match-config.ts
            </code>
            . Eligible fact types:{" "}
            <span className="font-mono text-xs text-foreground">
              {MATCHABLE_FACT_TYPES.join(", ")}
            </span>{" "}
            (stored{" "}
            <code className="rounded bg-muted px-1 py-0.5 text-xs">
              coursework
            </code>{" "}
            is excluded).
          </p>
        </div>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="font-mono text-sm">
              score = clamp(0, 100, round((raw_score / {MAX_RAW_MATCH_SCORE}) *
              100))
            </CardTitle>
            <CardDescription>
              Maximum possible raw score is{" "}
              <span className="font-semibold text-foreground">
                {MAX_RAW_MATCH_SCORE} points
              </span>{" "}
              before 0–100 normalization.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-4 font-medium">Component</th>
                    <th className="py-2 pr-4 font-medium">Weight</th>
                    <th className="py-2 pr-4 font-medium">Cap</th>
                    <th className="py-2 font-medium">Rule</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {scoreComponents.map((row) => (
                    <tr key={row.label}>
                      <td className="py-2.5 pr-4 font-medium text-foreground">
                        {row.label}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs tabular-nums text-foreground">
                        {row.weight}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs tabular-nums text-muted-foreground">
                        {row.cap}
                      </td>
                      <td className="py-2.5 text-xs text-muted-foreground">
                        {row.rule}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3 text-xs">
              <span className="font-medium text-muted-foreground">
                Display tiers:
              </span>
              {MATCH_LABELS.map((tier) => (
                <Badge key={tier.label} variant="outline" className="tabular-nums">
                  {tier.label}: {tier.minScore}+
                </Badge>
              ))}
            </div>
          </CardContent>
        </Card>
      </section>

      {/* (d) Email finding workflow */}
      <section aria-labelledby="email-finding-heading" className="space-y-4">
        <div className="space-y-1">
          <h2
            id="email-finding-heading"
            className="text-xl font-semibold tracking-tight text-foreground"
          >
            4. Email finding & honest confidence
          </h2>
          <p className="text-sm text-muted-foreground">
            Candidate discovery runs locally through DNS and optional SMTP
            probing without sending any messages.
          </p>
        </div>

        <Card>
          <CardContent className="space-y-4 pt-6">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {emailSteps.map((step) => (
                <div
                  key={step.step}
                  className="rounded-lg border border-border bg-muted/40 p-3.5"
                >
                  <div className="text-[11px] font-mono font-semibold text-primary">
                    {step.step}
                  </div>
                  <h3 className="mt-1 text-sm font-semibold text-foreground">
                    {step.title}
                  </h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {step.detail}
                  </p>
                </div>
              ))}
            </div>

            <div
              role="note"
              className="flex items-start gap-2.5 rounded-lg border border-warning/40 bg-warning/10 p-3.5 text-xs text-foreground"
            >
              <Mail className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
              <p>
                <strong>Honest status:</strong> All current founder emails in
                the database are{" "}
                <code className="rounded bg-card px-1 py-0.5">pattern_guess</code>{" "}
                because outbound TCP port 25 is blocked. They stay masked by
                default and nothing is ever sent to real founders.
              </p>
            </div>
          </CardContent>
        </Card>
      </section>

      {/* (e) Known limitations */}
      <section aria-labelledby="limitations-heading" className="space-y-4">
        <h2
          id="limitations-heading"
          className="text-xl font-semibold tracking-tight text-foreground"
        >
          5. Known limitations
        </h2>
        <Card>
          <CardContent className="pt-6">
            <ul className="space-y-2.5 text-sm text-muted-foreground">
              {KNOWN_LIMITATIONS.map((item) => (
                <li key={item} className="flex items-start gap-2.5">
                  <ShieldCheck
                    className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <span>{item}</span>
                </li>
              ))}
            </ul>

            <div className="mt-6 flex flex-wrap gap-3 border-t border-border pt-4">
              <Button size="sm" asChild>
                <Link href="/onboarding">Try with your CV or demo</Link>
              </Button>
              <Button size="sm" variant="outline" asChild>
                <Link href="/people">Browse ranked founders</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </section>
    </main>
  );
}
