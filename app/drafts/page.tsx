import { desc, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { drafts } from "@/db/schema";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function DraftIndexRedirectPage() {
  const user = await getSessionUser();
  if (!user) {
    redirect("/people");
  }

  const latestDraft = db
    .select({ founderId: drafts.founderId })
    .from(drafts)
    .where(eq(drafts.userId, user.id))
    .orderBy(desc(drafts.id))
    .limit(1)
    .all()[0];

  if (latestDraft) {
    redirect(`/drafts/${latestDraft.founderId}`);
  }

  redirect("/people");
}
