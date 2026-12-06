import { NextResponse } from "next/server";
import { rankFounders } from "@/lib/match-service";
import { setSessionCookie } from "@/lib/session";
import { seedDemoUser } from "@/scripts/seed-demo-user";

export const dynamic = "force-dynamic";

export async function POST() {
  const { user, facts } = seedDemoUser();
  setSessionCookie(user.id);
  const ranked = await rankFounders(user.id);
  return NextResponse.json({ user, facts, rankedCount: ranked.length });
}
