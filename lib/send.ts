import fs from "node:fs";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import nodemailer from "nodemailer";
import type Mail from "nodemailer/lib/mailer";
import { db } from "../db/index.ts";
import {
  drafts,
  outreach,
  type DraftStoredPayload,
} from "../db/schema.ts";
import { checkDraft } from "./claim-guard.ts";
import { TIMEOUTS } from "./config.ts";
import type { ClaimFlag } from "./draft-types.ts";
import { buildEvidence } from "./evidence.ts";
import { computeFollowupDueAt } from "./tracker-utils.ts";

export type SmtpMode = "smtp" | "dryrun";

export interface SendTestDraftInput {
  userId: number;
  founderId: number;
  draftId?: number | null;
  subject: string;
  body: string;
  sendAnyway?: boolean;
  // Ignored even if passed by caller; recipient is strictly TEST_RECIPIENT
  to?: string;
  recipient?: string;
  email?: string;
}

export interface SendTestDraftOptions {
  outboxDir?: string;
  smtpTransport?: Pick<Mail, "sendMail">;
}

export interface SendTestDraftResult {
  ok: true;
  draftId: number;
  outreachId: number;
  mode: SmtpMode;
  recipient: string;
  prefixedSubject: string;
  outboxPath: string | null;
  flags: ClaimFlag[];
}

export class SendError extends Error {
  status: number;
  flags: ClaimFlag[];

  constructor(message: string, status = 400, flags: ClaimFlag[] = []) {
    super(message);
    this.name = "SendError";
    this.status = status;
    this.flags = flags;
  }
}

export function resolveLockedRecipient(): string {
  const recipient = process.env.TEST_RECIPIENT?.trim() ?? "";
  if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    throw new SendError(
      "TEST_RECIPIENT environment variable must be set to a valid email address before sending.",
      400
    );
  }
  return recipient;
}

export function resolveSmtpMode(): SmtpMode {
  return process.env.SMTP_MODE?.trim().toLowerCase() === "smtp"
    ? "smtp"
    : "dryrun";
}

export function prefixTestSubject(founderName: string, subject: string): string {
  const cleanSubject = subject.trim();
  const prefix = `[TEST to ${founderName.trim()}] `;
  if (cleanSubject.startsWith(prefix)) {
    return cleanSubject;
  }
  return `${prefix}${cleanSubject}`;
}

function isStoredPayload(
  raw: DraftStoredPayload | unknown[]
): raw is DraftStoredPayload {
  return (
    typeof raw === "object" &&
    raw !== null &&
    !Array.isArray(raw) &&
    "version" in raw &&
    (raw as DraftStoredPayload).version === 2
  );
}

export async function sendTestDraft(
  input: SendTestDraftInput,
  options: SendTestDraftOptions = {}
): Promise<SendTestDraftResult> {
  // Explicitly ignore any caller-supplied recipient/to/email or founder DB email
  const lockedRecipient = resolveLockedRecipient();
  const mode = resolveSmtpMode();

  const subject = input.subject.trim();
  const body = input.body.trim();
  if (!subject || !body) {
    throw new SendError("Subject and email body are required.", 400);
  }

  const context = buildEvidence(input.userId, input.founderId);

  const existingDraft =
    input.draftId && input.draftId > 0
      ? db
          .select({
            id: drafts.id,
            subject: drafts.subject,
            body: drafts.body,
            evidence: drafts.evidence,
          })
          .from(drafts)
          .where(
            and(
              eq(drafts.id, input.draftId),
              eq(drafts.userId, input.userId),
              eq(drafts.founderId, input.founderId)
            )
          )
          .limit(1)
          .all()[0]
      : undefined;

  const isUneditedStructured =
    existingDraft &&
    isStoredPayload(existingDraft.evidence) &&
    existingDraft.subject.trim() === subject &&
    existingDraft.body.trim() === body;

  const guardOptions = {
    founderName: context.founder.name,
    userName: context.user.name,
    startupName: context.startup.name,
  };

  const guardResult = isUneditedStructured
    ? checkDraft(
        {
          subject,
          sentences: (existingDraft.evidence as DraftStoredPayload).sentences,
        },
        context.items,
        context.allowedNames,
        guardOptions
      )
    : checkDraft(body, context.items, context.allowedNames, guardOptions);

  if (!guardResult.ok && !input.sendAnyway) {
    throw new SendError(
      'Claim guard flagged unsupported claims. Fix the flagged lines or tick "Send anyway (I\'ve reviewed the flagged lines)" before sending.',
      422,
      guardResult.flags
    );
  }

  const prefixedSubject = prefixTestSubject(context.founder.name, subject);
  const fromAddress =
    process.env.SMTP_USER?.trim() || lockedRecipient;

  const mailOptions: Mail.Options = {
    from: fromAddress,
    to: lockedRecipient,
    subject: prefixedSubject,
    text: body,
  };

  let outboxPath: string | null = null;

  if (mode === "dryrun") {
    const transporter = nodemailer.createTransport({
      streamTransport: true,
      newline: "unix",
      buffer: true,
    });

    const info = await transporter.sendMail(mailOptions);
    const outboxDir =
      options.outboxDir ?? path.join(process.cwd(), "data", "outbox");
    fs.mkdirSync(outboxDir, { recursive: true });

    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const draftPart = existingDraft?.id ?? "new";
    const fileName = `${stamp}-founder-${input.founderId}-draft-${draftPart}.eml`;
    const fullPath = path.join(outboxDir, fileName);

    const rawMessage = Buffer.isBuffer(info.message)
      ? info.message
      : Buffer.from(String(info.message ?? ""), "utf8");
    fs.writeFileSync(fullPath, rawMessage);
    outboxPath = path.relative(process.cwd(), fullPath).replace(/\\/g, "/");
  } else {
    const transporter =
      options.smtpTransport ??
      (() => {
        const host = process.env.SMTP_HOST?.trim();
        const portRaw = process.env.SMTP_PORT?.trim();
        const user = process.env.SMTP_USER?.trim();
        const pass = process.env.SMTP_PASS?.trim();
        const port = portRaw ? Number.parseInt(portRaw, 10) : 587;

        if (!host || !Number.isFinite(port) || !user || !pass) {
          throw new SendError(
            "SMTP_HOST, SMTP_PORT, SMTP_USER, and SMTP_PASS must be configured when SMTP_MODE=smtp.",
            400
          );
        }

        return nodemailer.createTransport({
          host,
          port,
          secure: port === 465,
          auth: { user, pass },
          connectionTimeout: TIMEOUTS.smtpMs,
          greetingTimeout: TIMEOUTS.smtpMs,
          socketTimeout: TIMEOUTS.smtpMs,
        });
      })();

    await transporter.sendMail(mailOptions);
  }

  const persisted = db.transaction((tx) => {
    let savedDraftId: number;
    if (existingDraft) {
      tx.update(drafts)
        .set({
          subject,
          body,
          status: "sent_test",
        })
        .where(eq(drafts.id, existingDraft.id))
        .run();
      savedDraftId = existingDraft.id;
    } else {
      const insertedDraft = tx
        .insert(drafts)
        .values({
          userId: input.userId,
          founderId: input.founderId,
          subject,
          body,
          evidence: [],
          status: "sent_test",
        })
        .returning({ id: drafts.id })
        .all()[0];
      if (!insertedDraft) {
        throw new SendError("Failed to record sent draft.", 500);
      }
      savedDraftId = insertedDraft.id;
    }

    const noteParts = [
      `Sent test email via ${mode} mode to configured TEST_RECIPIENT`,
      outboxPath ? `outbox=${outboxPath}` : null,
      !guardResult.ok && input.sendAnyway ? "override=reviewed_flagged_lines" : null,
    ].filter(Boolean);

    const nowIso = new Date().toISOString();
    const followupDueAt = computeFollowupDueAt(nowIso);
    const defaultNote = noteParts.join("; ");

    const existingOutreach = tx
      .select({
        id: outreach.id,
        notes: outreach.notes,
      })
      .from(outreach)
      .where(
        and(
          eq(outreach.userId, input.userId),
          eq(outreach.founderId, input.founderId),
          eq(outreach.isDemo, false)
        )
      )
      .limit(1)
      .all()[0];

    let savedOutreachId: number;
    if (existingOutreach) {
      tx.update(outreach)
        .set({
          draftId: savedDraftId,
          status: "sent_test",
          sentAt: nowIso,
          followupDueAt,
          notes: existingOutreach.notes?.trim()
            ? existingOutreach.notes
            : defaultNote,
          updatedAt: nowIso,
        })
        .where(eq(outreach.id, existingOutreach.id))
        .run();
      savedOutreachId = existingOutreach.id;
    } else {
      const insertedOutreach = tx
        .insert(outreach)
        .values({
          userId: input.userId,
          founderId: input.founderId,
          draftId: savedDraftId,
          status: "sent_test",
          sentAt: nowIso,
          followupDueAt,
          isDemo: false,
          notes: defaultNote,
          updatedAt: nowIso,
        })
        .returning({ id: outreach.id })
        .all()[0];

      if (!insertedOutreach) {
        throw new SendError("Failed to record outreach row.", 500);
      }
      savedOutreachId = insertedOutreach.id;
    }

    return {
      draftId: savedDraftId,
      outreachId: savedOutreachId,
    };
  });

  return {
    ok: true,
    draftId: persisted.draftId,
    outreachId: persisted.outreachId,
    mode,
    recipient: lockedRecipient,
    prefixedSubject,
    outboxPath,
    flags: guardResult.flags,
  };
}
