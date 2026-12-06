import {
  BarChart3,
  CheckCircle2,
  FileText,
  Lock,
  MailCheck,
  Search,
  ShieldCheck,
} from "lucide-react";
import { LandingActions } from "@/components/landing-actions";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const FLOW_STEPS = [
  {
    step: "1",
    title: "Add your background",
    description:
      "Upload a PDF resume or fill quick prompts to extract structured, verified facts.",
    icon: FileText,
  },
  {
    step: "2",
    title: "Find the right people",
    description:
      "Rank startup founders using transparent overlap across college, companies, skills, and interests.",
    icon: Search,
  },
  {
    step: "3",
    title: "Draft a true email",
    description:
      "Every sentence is checked against cited evidence IDs before test delivery.",
    icon: MailCheck,
  },
  {
    step: "4",
    title: "Track outreach",
    description:
      "Manage test sends, 5-day follow-up reminders, notes, and replies in one board.",
    icon: CheckCircle2,
  },
];

const DIFFERENTIATORS = [
  {
    title: "Every claim has a source",
    description:
      "Evidence-linked drafts pair each statement with a profile fact ID, and the claim guard blocks invented numbers, unverified entities, and misattributed background before sending.",
    icon: ShieldCheck,
  },
  {
    title: "Explainable matches",
    description:
      "Every ranked founder shows exact points by category alongside the shared college, company, skill, or interest reason behind the score.",
    icon: BarChart3,
  },
  {
    title: "Honest email confidence",
    description:
      "Domain pattern guesses are clearly labelled instead of faked as verified, and nothing is ever sent to real founders.",
    icon: Lock,
  },
];

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-[calc(100vh-3.5rem)] max-w-5xl flex-col justify-between gap-12 px-6 py-12">
      <div className="space-y-12">
        <section className="space-y-6 border-b border-border pb-10">
          <div className="space-y-3">
            <h1 className="max-w-3xl text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
              Internship outreach to Indian startup founders, built on real
              overlap.
            </h1>
            <p className="max-w-2xl text-base text-muted-foreground">
              OutreachOS extracts verifiable facts from your background, ranks
              founders by shared paths with transparent reasons, and checks
              every email sentence against stored evidence before test delivery.
            </p>
          </div>

          <LandingActions />
        </section>

        <section aria-labelledby="flow-heading" className="space-y-4">
          <h2
            id="flow-heading"
            className="text-lg font-semibold tracking-tight text-foreground"
          >
            How the workflow runs
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {FLOW_STEPS.map((item) => {
              const Icon = item.icon;
              return (
                <Card key={item.step} className="bg-card">
                  <CardHeader className="pb-2">
                    <div className="mb-1 flex items-center justify-between text-xs font-medium text-muted-foreground">
                      <span>Step {item.step}</span>
                      <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
                    </div>
                    <CardTitle className="text-base">{item.title}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <CardDescription>{item.description}</CardDescription>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </section>

        <section aria-labelledby="different-heading" className="space-y-4">
          <h2
            id="different-heading"
            className="text-lg font-semibold tracking-tight text-foreground"
          >
            What makes it different
          </h2>
          <div className="grid gap-4 md:grid-cols-3">
            {DIFFERENTIATORS.map((card) => {
              const Icon = card.icon;
              return (
                <Card key={card.title} className="bg-card">
                  <CardHeader>
                    <div className="mb-1 inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-muted text-foreground">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <CardTitle className="text-base">{card.title}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm text-muted-foreground">
                      {card.description}
                    </p>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </section>
      </div>

      <footer className="border-t border-border pt-6 text-xs text-muted-foreground">
        Test mode: nothing is ever sent to founders.
      </footer>
    </main>
  );
}
