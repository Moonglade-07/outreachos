"use client";

import * as React from "react";
import { Bookmark } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";

interface SaveToggleButtonProps {
  founderId: number;
  initialSaved: boolean;
}

export function SaveToggleButton({
  founderId,
  initialSaved,
}: SaveToggleButtonProps) {
  const { toast } = useToast();
  const [saved, setSaved] = React.useState(initialSaved);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setSaved(initialSaved);
  }, [initialSaved, founderId]);

  async function handleToggle() {
    if (pending) return;
    const previous = saved;
    const next = !previous;
    setSaved(next);
    setError(null);
    setPending(true);

    try {
      const response = await fetch("/api/saved", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ founderId }),
      });

      const payload = (await response.json().catch(() => null)) as {
        saved?: boolean;
        error?: string;
      } | null;

      if (!response.ok || typeof payload?.saved !== "boolean") {
        throw new Error(payload?.error || "Could not update saved state");
      }

      setSaved(payload.saved);
      toast({
        variant: "success",
        title: payload.saved ? "Founder saved" : "Removed from saved",
      });
    } catch (err) {
      setSaved(previous);
      const message =
        err instanceof Error ? err.message : "Could not update saved state";
      setError(message);
      toast({
        variant: "error",
        title: "Save failed",
        description: message,
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        type="button"
        variant={saved ? "secondary" : "outline"}
        onClick={() => void handleToggle()}
        disabled={pending}
        aria-pressed={saved}
      >
        <Bookmark className={saved ? "h-4 w-4 fill-current" : "h-4 w-4"} />
        {saved ? "Saved" : "Save for later"}
      </Button>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
