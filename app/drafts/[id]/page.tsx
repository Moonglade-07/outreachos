import { and, desc, eq } from "drizzle-orm";
import { ArrowLeft, Mail } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  DraftEditorClient,
  type InitialDraftData,
} from "@/components/drafts/draft-editor";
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
import { drafts, founders, startups, type DraftStoredPayload } from "@/db/schema";
import { TEST_RECIPIENT } from "@/lib/config";
import { isLocalModelAvailable } from "@/lib/draft";
import { buildEvidence } from "@/lib/evidence";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

interface DraftPageProps {
  params: { id: string };
}

function isStoredPayload(
  raw: DraftStoredPayload | unknown[]
): raw is DraftStoredPayload {
  return (
    typeof raw === "object" &&
    raw !== null &&
    !Array.isArray(raw) &&
    "version" in raw &&
    (raw as DraftStoredPayload).version === 2
  );
}

export default async function DraftPage({ params }: DraftPageProps) {
  if (!/^\d+$/.test(params.id)) {
    notFound();
  }
  const founderId = Number.parseInt(params.id, 10);

  const founderRow = db
    .select({
      id: founders.id,
      name: founders.name,
      role: founders.role,
      startupId: startups.id,
      startupName: startups.name,
      startupSector: startups.sector,
      startupCity: startups.city,
    })
    .from(founders)
    .innerJoin(startups, eq(founders.startupId, startups.id))
    .where(eq(founders.id, founderId))
    .limit(1)
    .all()[0];

  if (!founderRow) {
    notFound();
  }

  const user = await getSessionUser();
  if (!user) {
    return (
      <main className="mx-auto flex min-h-screen max-w-4xl flex-col gap-6 px-6 py-10">
        <div>
          <Link
            href={`/people/${founderRow.id}`}
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to {founderRow.name}&apos;s profile
          </Link>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-xl">
              <Mail className="h-5 w-5 text-primary" />
              Add your background facts before drafting
            </CardTitle>
            <CardDescription>
              Drafting an evidence-linked email to {founderRow.name} at{" "}
              {founderRow.startupName} requires at least one saved background
              fact so every claim can be verified.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href="/onboarding">Go to onboarding</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href={`/people/${founderRow.id}`}>Return to profile</Link>
            </Button>
          </CardContent>
        </Card>
      </main>
    );
  }

  const evidenceContext = buildEvidence(user.id, founderId);

  const latestDraftRow = db
    .select({
      id: drafts.id,
      subject: drafts.subject,
      body: drafts.body,
      evidence: drafts.evidence,
      status: drafts.status,
    })
    .from(drafts)
    .where(and(eq(drafts.userId, user.id), eq(drafts.founderId, founderId)))
    .orderBy(desc(drafts.id))
    .limit(1)
    .all()[0];

  let initialDraft: InitialDraftData | null = null;
  if (latestDraftRow && isStoredPayload(latestDraftRow.evidence)) {
    const payload = latestDraftRow.evidence;
    initialDraft = {
      draftId: latestDraftRow.id,
      subject: latestDraftRow.subject,
      body: latestDraftRow.body,
      tone: payload.tone,
      method: payload.method,
      durationMs: payload.durationMs,
      noDirectOverlap: payload.noDirectOverlap,
      sentences: payload.sentences,
      evidenceUsed: payload.evidenceUsed,
      flags: payload.flags,
      fallbackReason: payload.fallbackReason ?? null,
      status: latestDraftRow.status,
    };
  }

  const testRecipientConfigured = Boolean(
    process.env.TEST_RECIPIENT?.trim() || TEST_RECIPIENT
  );
  const localModelAvailable = await isLocalModelAvailable();

  return (
    <main className="mx-auto flex min-h-screen max-w-6xl flex-col gap-6 px-6 py-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href={`/people/${founderRow.id}`}
            className="mb-2 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to {founderRow.name}&apos;s profile
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight">
            Draft email to {founderRow.name}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span>
              {founderRow.role ? `${founderRow.role} at ` : ""}
              {founderRow.startupName}
            </span>
            {founderRow.startupSector && (
              <Badge variant="outline">{founderRow.startupSector}</Badge>
            )}
            {founderRow.startupCity && (
              <Badge variant="outline">{founderRow.startupCity}</Badge>
            )}
          </div>
        </div>
      </div>

      <DraftEditorClient
        founderId={founderRow.id}
        founderName={founderRow.name}
        startupName={founderRow.startupName}
        initialUserName={user.name}
        initialDraft={initialDraft}
        allEvidence={evidenceContext.items}
        baseAllowedNames={evidenceContext.allowedNames}
        noDirectOverlap={evidenceContext.noDirectOverlap}
        testRecipientConfigured={testRecipientConfigured}
        localModelAvailable={localModelAvailable}
      />
    </main>
  );
}
