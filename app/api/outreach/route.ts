import { NextResponse } from "next/server";
import { z } from "zod";
import { OUTREACH_STATUSES } from "@/db/schema";
import { getSessionUser } from "@/lib/session";
import { logApiTiming } from "@/lib/timing";
import { getTrackerBoardPayload, updateOutreachEntry } from "@/lib/tracker";

export const dynamic = "force-dynamic";

const patchOutreachSchema = z
  .object({
    id: z.coerce.number().int().positive(),
    status: z.enum(OUTREACH_STATUSES).optional(),
    notes: z.string().max(4000).nullable().optional(),
  })
  .refine((val) => val.status !== undefined || val.notes !== undefined, {
    message: "Provide at least status or notes to update.",
  });

export async function GET() {
  const startedMs = performance.now();
  const user = await getSessionUser();
  const payload = getTrackerBoardPayload(user?.id ?? null);
  logApiTiming("GET /api/outreach", startedMs, `items=${payload.items.length}`);
  return NextResponse.json(payload);
}

export async function PATCH(request: Request) {
  const startedMs = performance.now();
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json(
      { error: "No active session found." },
      { status: 401 }
    );
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = patchOutreachSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid outreach update.", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const updated = updateOutreachEntry(user.id, parsed.data);
  if (!updated) {
    return NextResponse.json(
      { error: "Outreach record not found." },
      { status: 404 }
    );
  }

  logApiTiming("PATCH /api/outreach", startedMs, `id=${updated.id}`);
  return NextResponse.json({ item: updated });
}
