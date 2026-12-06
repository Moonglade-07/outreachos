import type { EmailBreakdown } from "../db/schema.ts";

export function maskEmail(email: string): string {
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf("@");
  if (atIndex <= 0) {
    return trimmed;
  }
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  return `${local[0]}***@${domain}`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatEmailBadge(emailStatus: string): {
  label: string;
  variant: "default" | "secondary" | "outline";
} {
  if (emailStatus === "verified") {
    return { label: "Verified", variant: "default" };
  }
  if (emailStatus === "pattern_guess") {
    return { label: "Pattern guess (unverified)", variant: "secondary" };
  }
  if (emailStatus === "catch_all") {
    return { label: "Catch-all domain (unverified)", variant: "outline" };
  }
  if (emailStatus === "invalid_domain" || emailStatus === "rejected") {
    return { label: "Unreachable", variant: "outline" };
  }
  return { label: "Unverified", variant: "outline" };
}

export function explainEmailConfidence(
  status: string,
  confidence: number | null,
  breakdown: EmailBreakdown | null
): string {
  if (confidence === null || status === "unverified") {
    return "Email enrichment has not been run for this founder yet.";
  }
  if (status === "verified") {
    return "The domain MX server accepted this mailbox during SMTP verification without catch-all behavior.";
  }
  if (status === "catch_all") {
    return "This domain appears to accept every address (catch-all), so this specific mailbox could not be confirmed; confidence is capped.";
  }
  if (status === "invalid_domain" || status === "rejected") {
    return "The domain has no reachable mail server or rejected the candidate address.";
  }
  if (breakdown?.mode === "pattern_only") {
    return "Scored from common founder name patterns and valid domain MX records (SMTP probing disabled).";
  }
  return "Scored from common founder name patterns and valid domain MX records because direct SMTP verification on port 25 was unreachable or inconclusive.";
}
