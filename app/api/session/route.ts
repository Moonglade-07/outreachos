import { NextResponse } from "next/server";
import { getOrCreateUser, getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  return NextResponse.json({ user });
}

export async function POST() {
  const user = await getOrCreateUser();
  return NextResponse.json({ user });
}
