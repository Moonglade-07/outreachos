import { NextResponse } from "next/server";
import { z } from "zod";
import { SendError, sendTestDraft } from "@/lib/send";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

const sendDraftSchema = z.object({
  founderId: z.coerce.number().int().positive(),
  draftId: z.coerce.number().int().positive().nullable().optional(),
  subject: z.string().trim().min(1).max(240),
  body: z.string().trim().min(1).max(5000),
  sendAnyway: z.boolean().optional().default(false),
});

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json(
      { error: "Complete onboarding before sending a test email." },
      { status: 400 }
    );
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = sendDraftSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid send payload.", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  try {
    // Only validated fields are passed forward; any extra recipient fields are discarded.
    const result = await sendTestDraft({
      userId: user.id,
      founderId: parsed.data.founderId,
      draftId: parsed.data.draftId,
      subject: parsed.data.subject,
      body: parsed.data.body,
      sendAnyway: parsed.data.sendAnyway,
    });

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof SendError) {
      return NextResponse.json(
        { error: error.message, flags: error.flags },
        { status: error.status }
      );
    }

    return NextResponse.json(
      { error: "Failed to send test email." },
      { status: 500 }
    );
  }
}
