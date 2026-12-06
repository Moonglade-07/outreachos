import Link from "next/link";
import { count } from "drizzle-orm";
import {
  CheckCircle2,
  Database,
  FileText,
  MailCheck,
  Search,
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
import { db } from "@/db";
import { drafts, founders, jobs, outreach, startups } from "@/db/schema";

export const dynamic = "force-dynamic";

interface WorkspaceStats {
  ready: boolean;
  startups: number;
  founders: number;
  drafts: number;
  outreach: number;
  queuedJobs: number;
}

function getWorkspaceStats(): WorkspaceStats {
  try {
    const [{ total: startupCount }] = db
      .select({ total: count() })
      .from(startups)
      .all();
    const [{ total: founderCount }] = db
      .select({ total: count() })
      .from(founders)
      .all();
    const [{ total: draftCount }] = db
      .select({ total: count() })
      .from(drafts)
      .all();
    const [{ total: outreachCount }] = db
      .select({ total: count() })
      .from(outreach)
      .all();
    const [{ total: jobCount }] = db
      .select({ total: count() })
      .from(jobs)
      .all();

    return {
      ready: true,
      startups: startupCount,
      founders: founderCount,
      drafts: draftCount,
      outreach: outreachCount,
      queuedJobs: jobCount,
    };
  } catch {
    return {
      ready: false,
      startups: 0,
      founders: 0,
      drafts: 0,
      outreach: 0,
      queuedJobs: 0,
    };
  }
}

const workflowSteps = [
  {
    step: "01",
    title: "Add Background & Extract Facts",
    description:
      "Upload a CV or fill a quick form to extract verifiable education, company, skill, interest, and project facts.",
    icon: FileText,
  },
  {
    step: "02",
    title: "Ranked Startup Founders",
    description:
      "Discover Indian startup founders ranked by warm-path score across shared college, companies, skills, and interests.",
    icon: Search,
  },
  {
    step: "03",
    title: "Founder Profile & Confidence",
    description:
      "Inspect startup context, founder background, match reasons, and email confidence from the Rust verifier.",
    icon: MailCheck,
  },
  {
    step: "04",
    title: "Evidence-Linked Draft & Test Send",
    description:
      "Every sentence cites a fact ID and passes the claim-guard checker. SMTP sends are locked to TEST_RECIPIENT.",
    icon: Send,
  },
  {
    step: "05",
    title: "Outreach Tracker",
    description:
      "Track every conversation across drafted, sent_test, replied, followup, and closed stages.",
    icon: CheckCircle2,
  },
];

export default function HomePage() {
  const stats = getWorkspaceStats();

  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col gap-8 px-6 py-12">
      <header className="flex flex-col gap-4 border-b pb-8 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Badge variant="secondary">OutreachOS</Badge>
            <Badge variant={stats.ready ? "default" : "outline"}>
              <Database className="mr-1 h-3 w-3" />
              {stats.ready ? "SQLite Ready" : "Migrations Pending"}
            </Badge>
          </div>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            Cold Outreach for Indian Startup Internships
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground sm:text-base">
            Evidence-linked cold emails, warm-path founder ranking, and safe
            self-test SMTP delivery powered by local open-source tooling.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" asChild>
            <Link href="/onboarding">Start Onboarding</Link>
          </Button>
          <Button variant="secondary" size="sm" asChild>
            <Link href="/people">Ranked Founders</Link>
          </Button>
          <Button variant="outline" size="sm" asChild>
            <a href="#workflow">View 5-Step Flow</a>
          </Button>
        </div>
      </header>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {[
          { label: "Startups", value: stats.startups },
          { label: "Founders", value: stats.founders },
          { label: "Drafts", value: stats.drafts },
          { label: "Outreach", value: stats.outreach },
          { label: "Jobs", value: stats.queuedJobs },
        ].map((item) => (
          <Card key={item.label}>
            <CardHeader className="pb-2">
              <CardDescription>{item.label}</CardDescription>
              <CardTitle className="text-2xl tabular-nums">
                {item.value}
              </CardTitle>
            </CardHeader>
          </Card>
        ))}
      </section>

      <section id="workflow" className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {workflowSteps.map((item) => {
          const Icon = item.icon;
          return (
            <Card key={item.step}>
              <CardHeader>
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">
                    STEP {item.step}
                  </span>
                  <Icon className="h-4 w-4 text-muted-foreground" />
                </div>
                <CardTitle className="text-base">{item.title}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  {item.description}
                </p>
              </CardContent>
            </Card>
          );
        })}

        <Card>
          <CardHeader>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">
                SAFEGUARDS
              </span>
              <ShieldCheck className="h-4 w-4 text-muted-foreground" />
            </div>
            <CardTitle className="text-base">Claim Guard & Test Lock</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p className="flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              Fact-ID citations verified before saving or sending.
            </p>
            <p>Outbound SMTP always overrides recipient to TEST_RECIPIENT.</p>
          </CardContent>
        </Card>
      </section>
    </main>
  );
}
