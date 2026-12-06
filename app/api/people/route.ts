import { NextResponse } from "next/server";
import { z } from "zod";
import {
  DEFAULT_PEOPLE_PAGE_SIZE,
  getRankedPeoplePage,
  MAX_PEOPLE_PAGE_SIZE,
} from "@/lib/people";
import { getSessionUser } from "@/lib/session";
import { logApiTiming } from "@/lib/timing";

export const dynamic = "force-dynamic";

const peopleParamsSchema = z.object({
  q: z.string().trim().max(120).optional().default(""),
  sector: z.string().trim().max(80).optional().default(""),
  city: z.string().trim().max(80).optional().default(""),
  stage: z.string().trim().max(40).optional().default(""),
  saved: z
    .enum(["1", "true", "0", "false"])
    .optional()
    .transform((val) => val === "1" || val === "true"),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .optional()
    .default(DEFAULT_PEOPLE_PAGE_SIZE)
    .transform((n) => Math.min(MAX_PEOPLE_PAGE_SIZE, n)),
});

export async function GET(request: Request) {
  const startedMs = performance.now();
  const { searchParams } = new URL(request.url);

  const rawParams = {
    q: searchParams.get("q") ?? undefined,
    sector: searchParams.get("sector") ?? undefined,
    city: searchParams.get("city") ?? undefined,
    stage: searchParams.get("stage") ?? undefined,
    saved: searchParams.get("saved") ?? undefined,
    page: searchParams.get("page") ?? undefined,
    pageSize: searchParams.get("pageSize") ?? undefined,
  };

  const parsed = peopleParamsSchema.safeParse(rawParams);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid query parameters.", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const user = await getSessionUser();
  const payload = await getRankedPeoplePage(user?.id ?? null, parsed.data);
  logApiTiming(
    "GET /api/people",
    startedMs,
    `total=${payload.total} page=${payload.page}`
  );
  return NextResponse.json(payload);
}
