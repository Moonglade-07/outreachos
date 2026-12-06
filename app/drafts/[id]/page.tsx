import { eq } from "drizzle-orm";
import { ArrowLeft, Mail } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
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
import { founders, startups } from "@/db/schema";

export const dynamic = "force-dynamic";

interface DraftPlaceholderPageProps {
  params: { id: string };
}

export default function DraftPlaceholderPage({
  params,
}: DraftPlaceholderPageProps) {
  if (!/^\d+$/.test(params.id)) {
    notFound();
  }
  const founderId = Number.parseInt(params.id, 10);

  const row = db
    .select({
      id: founders.id,
      name: founders.name,
      role: founders.role,
      startupName: startups.name,
    })
    .from(founders)
    .innerJoin(startups, eq(founders.startupId, startups.id))
    .where(eq(founders.id, founderId))
    .limit(1)
    .all()[0];

  if (!row) {
    notFound();
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col gap-6 px-6 py-10">
      <div>
        <Link
          href={`/people/${row.id}`}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to {row.name}&apos;s profile
        </Link>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Badge variant="secondary">Coming Next</Badge>
          </div>
          <CardTitle className="flex items-center gap-2 text-2xl">
            <Mail className="h-5 w-5 text-primary" />
            Draft cold email to {row.name}
          </CardTitle>
          <CardDescription>
            {row.role ? `${row.role} at ` : ""}
            {row.startupName}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-muted-foreground">
          <p>
            Evidence-linked cold email drafting with fact-ID citations, claim
            guard checks, and test-only delivery to your own{" "}
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
              TEST_RECIPIENT
            </code>{" "}
            is coming in the next step.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link href={`/people/${row.id}`}>Return to profile</Link>
            </Button>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/people">Browse ranked founders</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
