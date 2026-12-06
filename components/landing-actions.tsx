"use client";

import * as React from "react";
import { Loader2, Sparkles, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

export function LandingActions() {
  const router = useRouter();
  const [loadingDemo, setLoadingDemo] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function handleTryDemo() {
    setError(null);
    setLoadingDemo(true);
    try {
      const response = await fetch("/api/onboarding/demo", { method: "POST" });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(body?.error || "Could not load demo profile.");
      }
      router.push("/people");
      router.refresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not load demo profile."
      );
      setLoadingDemo(false);
    }
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          size="lg"
          disabled={loadingDemo}
          onClick={() => void handleTryDemo()}
        >
          {loadingDemo ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          )}
          {loadingDemo ? "Loading demo profile..." : "Try the demo profile"}
        </Button>

        <Button size="lg" variant="outline" asChild>
          <Link href="/onboarding">
            <Upload className="h-4 w-4" aria-hidden="true" />
            Upload your CV
          </Link>
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
