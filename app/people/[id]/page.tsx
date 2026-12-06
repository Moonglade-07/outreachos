import { and, eq } from "drizzle-orm";
import {
  ArrowLeft,
  Building2,
  ExternalLink,
  Globe,
  Mail,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SaveToggleButton } from "@/components/people/save-toggle-button";
import { ScoreRing } from "@/components/people/score-ring";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { db } from "@/db";
import { founders, matches, savedFounders, startups } from "@/db/schema";
import { isShowEmailsEnabled } from "@/lib/config";
import {
  explainEmailConfidence,
  formatEmailBadge,
  getInitials,
  maskEmail,
} from "@/lib/email-display";
import { matchLabel } from "@/lib/match-config";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

interface FounderProfilePageProps {
  params: { id: string };
  searchParams: {
    q?: string;
    sector?: string;
    city?: string;
    stage?: string;
    saved?: string;
    page?: string;
  };
}

const SHARED_HIGHLIGHT_CLASS =
  "border-success/40 bg-success/15 text-foreground font-medium";

function buildPeopleBackHref(
  searchParams: FounderProfilePageProps["searchParams"]
): string {
  const params = new URLSearchParams();
  if (searchParams.q?.trim()) params.set("q", searchParams.q.trim());
  if (searchParams.sector?.trim() && searchParams.sector !== "all") {
    params.set("sector", searchParams.sector.trim());
  }
  if (searchParams.city?.trim() && searchParams.city !== "all") {
    params.set("city", searchParams.city.trim());
  }
  if (searchParams.stage?.trim() && searchParams.stage !== "all") {
    params.set("stage", searchParams.stage.trim());
  }
  if (searchParams.saved === "1" || searchParams.saved === "true") {
    params.set("saved", "1");
  }
  if (searchParams.page?.trim() && searchParams.page !== "1") {
    params.set("page", searchParams.page.trim());
  }
  const qs = params.toString();
  return qs ? `/people?${qs}` : "/people";
}

function safeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

export default async function FounderProfilePage({
  params,
  searchParams,
}: FounderProfilePageProps) {
  if (!/^\d+$/.test(params.id)) {
    notFound();
  }
  const founderId = Number.parseInt(params.id, 10);
  const user = await getSessionUser();
  const activeUserId = user?.id ?? -1;

  // Single SQLite query joining founder + startup + user's match row
  const row = db
    .select({
      id: founders.id,
      name: founders.name,
      role: founders.role,
      linkedinUrl: founders.linkedinUrl,
      bio: founders.bio,
      education: founders.education,
      pastCompanies: founders.pastCompanies,
      skills: founders.skills,
      interests: founders.interests,
      email: founders.email,
      emailStatus: founders.emailStatus,
      emailConfidence: founders.emailConfidence,
      emailBreakdown: founders.emailBreakdown,
      sourceUrl: founders.sourceUrl,
      startupId: startups.id,
      startupName: startups.name,
      startupWebsite: startups.website,
      startupDomain: startups.domain,
      startupSector: startups.sector,
      startupStage: startups.stage,
      startupCity: startups.city,
      startupTeamSize: startups.teamSize,
      startupWhyGood: startups.whyGood,
      startupSourceUrl: startups.sourceUrl,
      matchScore: matches.score,
      matchReasons: matches.reasons,
      matchBreakdown: matches.breakdown,
      savedFounderId: savedFounders.founderId,
    })
    .from(founders)
    .innerJoin(startups, eq(founders.startupId, startups.id))
    .leftJoin(
      matches,
      and(eq(matches.founderId, founders.id), eq(matches.userId, activeUserId))
    )
    .leftJoin(
      savedFounders,
      and(
        eq(savedFounders.founderId, founders.id),
        eq(savedFounders.userId, activeUserId)
      )
    )
    .where(eq(founders.id, founderId))
    .limit(1)
    .all()[0];

  if (!row) {
    notFound();
  }

  const backHref = buildPeopleBackHref(searchParams);
  const score = Math.round(row.matchScore ?? 0);
  const strengthLabel = matchLabel(score);
  const reasons = row.matchReasons ?? [];

  const matchedCollege = reasons.some((reason) => reason.kind === "college");
  const matchedCompanies = new Set(
    reasons
      .filter((reason) => reason.kind === "company")
      .map((reason) => reason.evidence.toLowerCase())
  );
  const matchedSkills = new Set(
    reasons
      .filter((reason) => reason.kind === "skill")
      .map((reason) => reason.evidence.toLowerCase())
  );
  const matchedInterests = new Set(
    reasons
      .filter((reason) => reason.kind === "interest")
      .map((reason) => reason.evidence.toLowerCase())
  );

  const showFullEmails = isShowEmailsEnabled();
  const displayedEmail = row.email
    ? showFullEmails
      ? row.email
      : maskEmail(row.email)
    : null;
  const emailBadge = formatEmailBadge(row.emailStatus);
  const confidenceNumber =
    row.emailConfidence !== null ? Math.round(row.emailConfidence) : null;
  const confidenceExplanation = explainEmailConfidence(
    row.emailStatus,
    row.emailConfidence,
    row.emailBreakdown
  );

  const websiteUrl = safeExternalUrl(row.startupWebsite);
  const linkedinUrl = safeExternalUrl(row.linkedinUrl);
  const startupSourceUrl = safeExternalUrl(row.startupSourceUrl);
  const founderSourceUrl = safeExternalUrl(row.sourceUrl);

  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col gap-6 px-6 py-10">
      <div>
        <Link
          href={backHref}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to ranked founders
        </Link>
      </div>

      {/* a. Header */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-4">
              <div
                aria-hidden="true"
                className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-primary/10 text-lg font-semibold text-primary"
              >
                {getInitials(row.name)}
              </div>
              <div className="space-y-1.5">
                <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                  {row.name}
                </h1>
                <p className="text-sm text-muted-foreground">
                  {row.role ? `${row.role} at ` : ""}
                  <span className="font-medium text-foreground">
                    {row.startupName}
                  </span>
                </p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {row.startupSector && (
                    <Badge variant="outline">{row.startupSector}</Badge>
                  )}
                  {row.startupCity && (
                    <Badge variant="outline">{row.startupCity}</Badge>
                  )}
                  {row.startupStage && (
                    <Badge variant="outline">{row.startupStage}</Badge>
                  )}
                </div>
                {(websiteUrl || linkedinUrl) && (
                  <div className="flex flex-wrap gap-3 pt-1 text-xs">
                    {websiteUrl && (
                      <a
                        href={websiteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        <Globe className="h-3.5 w-3.5" />
                        Website
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {linkedinUrl && (
                      <a
                        href={linkedinUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        LinkedIn
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* g. Primary Draft CTA */}
            <div className="flex flex-wrap items-start gap-2">
              <SaveToggleButton
                founderId={row.id}
                initialSaved={row.savedFounderId !== null}
              />
              <Button asChild>
                <Link href={`/drafts/${row.id}`}>
                  <Mail className="h-4 w-4" />
                  Draft email
                </Link>
              </Button>
            </div>
          </div>
        </CardHeader>
      </Card>

      {/* b. What you have in common */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Sparkles className="h-4 w-4 text-primary" />
                What you have in common
              </CardTitle>
              <CardDescription>
                {row.matchScore !== null
                  ? "Verified shared background signals used to score this match."
                  : "Save your onboarding profile to compute your match score with this founder."}
              </CardDescription>
            </div>
            <div className="flex items-center gap-3">
              <ScoreRing score={score} />
              <Badge variant="secondary">{strengthLabel}</Badge>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {reasons.length > 0 ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {reasons.map((reason, idx) => (
                <div
                  key={`${reason.kind}-${idx}`}
                  className={`rounded-lg border p-3.5 ${SHARED_HIGHLIGHT_CLASS}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm">{reason.text}</p>
                    <Badge variant="secondary" className="shrink-0 tabular-nums">
                      +{reason.weight} pts
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs font-normal text-muted-foreground">
                    Matched fact: {reason.evidence}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
              No direct overlap found. This match is based on topic similarity
              only.
            </p>
          )}
        </CardContent>
      </Card>

      {/* c. Background */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Background</CardTitle>
          <CardDescription>
            Curated founder bio, education, companies, skills, and interests.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {row.bio && (
            <p className="text-sm leading-relaxed text-foreground">{row.bio}</p>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Education
              </p>
              {row.education ? (
                <Badge
                  variant="outline"
                  className={matchedCollege ? SHARED_HIGHLIGHT_CLASS : ""}
                >
                  {row.education}
                </Badge>
              ) : (
                <p className="text-xs text-muted-foreground">Not published</p>
              )}
            </div>

            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Past companies
              </p>
              {row.pastCompanies.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {row.pastCompanies.map((company) => (
                    <Badge
                      key={company}
                      variant="outline"
                      className={
                        matchedCompanies.has(company.toLowerCase())
                          ? SHARED_HIGHLIGHT_CLASS
                          : ""
                      }
                    >
                      {company}
                    </Badge>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">Not published</p>
              )}
            </div>

            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Skills
              </p>
              {row.skills.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {row.skills.map((skill) => (
                    <Badge
                      key={skill}
                      variant="outline"
                      className={
                        matchedSkills.has(skill.toLowerCase())
                          ? SHARED_HIGHLIGHT_CLASS
                          : ""
                      }
                    >
                      {skill}
                    </Badge>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">Not published</p>
              )}
            </div>

            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Interests
              </p>
              {row.interests.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {row.interests.map((interest) => (
                    <Badge
                      key={interest}
                      variant="outline"
                      className={
                        matchedInterests.has(interest.toLowerCase())
                          ? SHARED_HIGHLIGHT_CLASS
                          : ""
                      }
                    >
                      {interest}
                    </Badge>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">Not published</p>
              )}
            </div>
          </div>

          {/* e. Founder source */}
          {founderSourceUrl && (
            <div className="border-t pt-3 text-xs">
              <a
                href={founderSourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-primary hover:underline"
              >
                Where this information came from
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          )}
        </CardContent>
      </Card>

      {/* d. Startup card */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Building2 className="h-4 w-4 text-primary" />
                {row.startupName}
              </CardTitle>
              <CardDescription>{row.startupDomain}</CardDescription>
            </div>
            {startupSourceUrl && (
              <Button variant="outline" size="sm" asChild>
                <a
                  href={startupSourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Source
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <div className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/30 p-3.5 text-xs sm:grid-cols-4">
            <div>
              <p className="text-muted-foreground">Sector</p>
              <p className="mt-0.5 font-medium">
                {row.startupSector ?? "Not published"}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground">Stage</p>
              <p className="mt-0.5 font-medium">
                {row.startupStage ?? "Not published"}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground">City</p>
              <p className="mt-0.5 font-medium">
                {row.startupCity ?? "Not published"}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground">Team size</p>
              <p className="mt-0.5 font-medium">
                {row.startupTeamSize ?? "Not published"}
              </p>
            </div>
          </div>

          {row.startupWhyGood && (
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Why it&apos;s good for interns
              </p>
              <p className="leading-relaxed text-foreground">
                {row.startupWhyGood}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* f. Email block */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-lg">Email intelligence</CardTitle>
              <CardDescription>
                Address pattern score and DNS/SMTP check from the Rust verifier.
              </CardDescription>
            </div>
            <Badge variant={emailBadge.variant}>{emailBadge.label}</Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-4 rounded-lg border p-3.5">
            <div>
              <p className="text-xs text-muted-foreground">Address</p>
              <p className="font-mono text-sm font-medium">
                {displayedEmail ?? "Not enriched yet"}
              </p>
            </div>
            <div className="text-right">
              <p className="text-xs text-muted-foreground">Confidence</p>
              <p className="font-mono text-base font-semibold tabular-nums">
                {confidenceNumber !== null ? `${confidenceNumber} / 100` : "—"}
              </p>
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            {confidenceExplanation}
          </p>

          {row.emailBreakdown && (
            <div className="space-y-2 rounded-lg border bg-muted/30 p-3.5 text-xs">
              <div className="grid gap-2 sm:grid-cols-2">
                <div>
                  <span className="text-muted-foreground">Pattern: </span>
                  <span className="font-mono font-medium">
                    {row.emailBreakdown.pattern ?? "—"}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground">MX result: </span>
                  <span className="font-mono font-medium">
                    {row.emailBreakdown.mx}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground">SMTP result: </span>
                  <span className="font-mono font-medium">
                    {row.emailBreakdown.smtp}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground">Catch-all: </span>
                  <span className="font-mono font-medium">
                    {row.emailBreakdown.catch_all ? "yes" : "no"}
                  </span>
                </div>
              </div>
              {row.emailBreakdown.notes.length > 0 && (
                <div className="border-t pt-2 text-muted-foreground">
                  <span className="font-medium text-foreground">Notes: </span>
                  {row.emailBreakdown.notes.join(" · ")}
                </div>
              )}
            </div>
          )}

          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            This is a guess. Nothing is sent to founders in this app.
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
