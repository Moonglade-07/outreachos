import { NextResponse } from "next/server";
import { z } from "zod";
import {
  deduplicateFacts,
  normalizeFactValue,
  type ExtractedFact,
} from "@/lib/extract";
import { getOrCreateUser } from "@/lib/session";

export const dynamic = "force-dynamic";

const onboardingFormSchema = z.object({
  education: z.string().trim().max(500).optional().default(""),
  pastCompanies: z.string().trim().max(500).optional().default(""),
  skills: z.string().trim().max(800).optional().default(""),
  interests: z.string().trim().max(800).optional().default(""),
  lookingFor: z.string().trim().max(600).optional().default(""),
  proudProject: z.string().trim().max(600).optional().default(""),
  whyStartups: z.string().trim().max(600).optional().default(""),
});

function splitListField(raw: string, pattern: RegExp): string[] {
  return raw
    .split(pattern)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export async function POST(request: Request) {
  await getOrCreateUser();

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  const parsed = onboardingFormSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Please check your inputs and keep answers concise.",
        issues: parsed.error.issues,
      },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const facts: ExtractedFact[] = [];

  for (const entry of splitListField(data.education, /[;\r\n]+/)) {
    facts.push({
      type: "education",
      value: normalizeFactValue("education", entry),
      source_snippet: entry,
    });
  }

  for (const entry of splitListField(data.pastCompanies, /[,|;\r\n]+/)) {
    facts.push({
      type: "company",
      value: normalizeFactValue("company", entry),
      source_snippet: entry,
    });
  }

  for (const entry of splitListField(data.skills, /[,|;\r\n]+/)) {
    facts.push({
      type: "skill",
      value: normalizeFactValue("skill", entry),
      source_snippet: entry,
    });
  }

  for (const entry of splitListField(data.interests, /[,|;\r\n]+/)) {
    facts.push({
      type: "interest",
      value: normalizeFactValue("interest", entry),
      source_snippet: entry,
    });
  }

  if (data.lookingFor) {
    facts.push({
      type: "interest",
      value: data.lookingFor.replace(/\s+/g, " ").trim(),
      source_snippet: data.lookingFor,
    });
  }

  if (data.proudProject) {
    facts.push({
      type: "project",
      value: data.proudProject.replace(/\s+/g, " ").trim(),
      source_snippet: data.proudProject,
    });
  }

  if (data.whyStartups) {
    facts.push({
      type: "interest",
      value: data.whyStartups.replace(/\s+/g, " ").trim(),
      source_snippet: data.whyStartups,
    });
  }

  const normalized = deduplicateFacts(facts);
  if (normalized.length === 0) {
    return NextResponse.json(
      { error: "Please fill in at least one field before continuing." },
      { status: 400 }
    );
  }

  return NextResponse.json({ facts: normalized });
}
