import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { founders, users } from "@/db/schema";
import { generateDraft } from "@/lib/draft";
import { draftToneSchema } from "@/lib/draft-types";
import { getOrCreateUser } from "@/lib/session";
import { logApiTiming } from "@/lib/timing";

export const dynamic = "force-dynamic";

const streamRequestSchema = z.object({
  founderId: z.coerce.number().int().positive(),
  tone: draftToneSchema.default("casual"),
  mode: z.enum(["template", "ollama"]).optional().default("template"),
  followup: z.boolean().optional().default(false),
  userName: z.string().trim().min(1).max(120).optional(),
  ollamaUrl: z.string().trim().max(240).optional(),
});

function formatSseEvent(eventName: string, payload: unknown): string {
  return `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
}

export async function POST(request: Request) {
  const startedMs = performance.now();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = streamRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid draft request.", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const user = await getOrCreateUser();
  const { founderId, tone, mode, followup, userName, ollamaUrl } = parsed.data;

  const founderExists = db
    .select({ id: founders.id })
    .from(founders)
    .where(eq(founders.id, founderId))
    .limit(1)
    .all()[0];

  if (!founderExists) {
    return NextResponse.json({ error: "Founder not found." }, { status: 404 });
  }

  const cleanUserName = userName?.trim();
  if (cleanUserName && cleanUserName !== user.name) {
    db.update(users)
      .set({ name: cleanUserName })
      .where(eq(users.id, user.id))
      .run();
  }

  const abortController = new AbortController();
  const onRequestAbort = () => abortController.abort();
  if (request.signal.aborted) {
    abortController.abort();
  } else {
    request.signal.addEventListener("abort", onRequestAbort, { once: true });
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const push = (eventName: string, payload: unknown) => {
        if (closed || abortController.signal.aborted) return;
        try {
          controller.enqueue(
            encoder.encode(formatSseEvent(eventName, payload))
          );
        } catch {
          closed = true;
        }
      };

      try {
        const result = await generateDraft({
          userId: user.id,
          founderId,
          tone,
          mode,
          followup,
          userName: cleanUserName ?? user.name,
          ollamaUrl,
          signal: abortController.signal,
          onStatus: (message) => {
            push("status", {
              message,
              reset: message.startsWith("Retrying"),
            });
          },
          onToken: (token) => {
            push("token", { token });
          },
        });

        push("final", result);
      } catch (error) {
        if (!abortController.signal.aborted) {
          push("error", {
            error:
              error instanceof Error
                ? error.message
                : "Failed to generate draft.",
          });
        }
      } finally {
        logApiTiming(
          "POST /api/drafts/stream",
          startedMs,
          `founderId=${founderId} mode=${mode} followup=${followup}`
        );
        request.signal.removeEventListener("abort", onRequestAbort);
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            // Stream already closed by client disconnect
          }
        }
      }
    },
    cancel() {
      request.signal.removeEventListener("abort", onRequestAbort);
      abortController.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
