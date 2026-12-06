import { NextResponse } from "next/server";
import { setSessionCookie } from "@/lib/session";
import { seedDemoUser } from "@/scripts/seed-demo-user";

export const dynamic = "force-dynamic";

export async function POST() {
  const { user, facts } = seedDemoUser();
  setSessionCookie(user.id);
  return NextResponse.json({ user, facts });
}
