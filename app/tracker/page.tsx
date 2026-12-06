import { TrackerClient } from "@/components/tracker/tracker-client";
import { getSessionUser } from "@/lib/session";
import { getTrackerBoardPayload } from "@/lib/tracker";

export const dynamic = "force-dynamic";

export default async function TrackerPage() {
  const user = await getSessionUser();
  const initialData = getTrackerBoardPayload(user?.id ?? null);

  return (
    <main className="mx-auto flex min-h-screen max-w-6xl flex-col px-6 py-10">
      <TrackerClient initialData={initialData} />
    </main>
  );
}
