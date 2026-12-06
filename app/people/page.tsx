import { PeopleClient } from "@/components/people/people-client";
import { getRankedPeoplePage } from "@/lib/people";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

interface PeoplePageProps {
  searchParams?: {
    q?: string;
    sector?: string;
    city?: string;
    stage?: string;
    saved?: string;
    page?: string;
  };
}

function parsePageParam(raw?: string): number {
  if (!raw || !/^\d+$/.test(raw)) return 1;
  return Math.max(1, Number.parseInt(raw, 10));
}

export default async function PeoplePage({ searchParams }: PeoplePageProps) {
  const user = await getSessionUser();
  const q = searchParams?.q?.trim() || "";
  const sector =
    searchParams?.sector?.trim() && searchParams.sector !== "all"
      ? searchParams.sector.trim()
      : "all";
  const city =
    searchParams?.city?.trim() && searchParams.city !== "all"
      ? searchParams.city.trim()
      : "all";
  const stage =
    searchParams?.stage?.trim() && searchParams.stage !== "all"
      ? searchParams.stage.trim()
      : "all";
  const saved = searchParams?.saved === "1" || searchParams?.saved === "true";
  const page = parsePageParam(searchParams?.page);

  const initialData = await getRankedPeoplePage(user?.id ?? null, {
    q: q || undefined,
    sector: sector === "all" ? undefined : sector,
    city: city === "all" ? undefined : city,
    stage: stage === "all" ? undefined : stage,
    saved,
    page,
    pageSize: 12,
  });

  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col px-6 py-10">
      <PeopleClient
        initialData={initialData}
        initialFilters={{ q, sector, city, stage, saved, page }}
      />
    </main>
  );
}
