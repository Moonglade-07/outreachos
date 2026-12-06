import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { facts, matches } from "@/db/schema";
import { rankFounders } from "@/lib/match-service";
import { getSessionUser, setSessionCookie } from "@/lib/session";
import { getTrackerBoardPayload } from "@/lib/tracker";
import { seedDemoOutreachActivity } from "@/lib/tracker-demo";
import { seedDemoUser } from "@/scripts/seed-demo-user";

export const dynamic = "force-dynamic";

export async function POST() {
  let user = await getSessionUser();
  let userHasFacts = false;

  if (user) {
    const existingFact = db
      .select({ id: facts.id })
      .from(facts)
      .where(eq(facts.userId, user.id))
      .limit(1)
      .all()[0];
    userHasFacts = Boolean(existingFact);
  }

  if (!user || !userHasFacts) {
    const seeded = seedDemoUser();
    user = seeded.user;
    setSessionCookie(user.id);
    await rankFounders(user.id);
  } else {
    const existingMatch = db
      .select({ founderId: matches.founderId })
      .from(matches)
      .where(eq(matches.userId, user.id))
      .limit(1)
      .all()[0];
    if (!existingMatch) {
      await rankFounders(user.id);
    }
  }

  const seededActivity = seedDemoOutreachActivity(user.id);
  const payload = getTrackerBoardPayload(user.id);

  return NextResponse.json({
    ...payload,
    insertedCount: seededActivity.insertedCount,
  });
}
