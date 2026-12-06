import { PeopleClient } from "@/components/people/people-client";
import { getRankedPeoplePage } from "@/lib/people";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function PeoplePage() {
  const user = await getSessionUser();
  const initialData = await getRankedPeoplePage(user?.id ?? null, {
    page: 1,
    pageSize: 12,
  });

  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col px-6 py-10">
      <PeopleClient initialData={initialData} />
    </main>
  );
}
