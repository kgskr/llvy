import Link from "next/link";
import { getTournamentList } from "@/lib/tournaments";
import { canManage } from "@/lib/capabilities";
import { TOURNAMENT_STATE_LABELS } from "@/lib/tournament-input";
import { TournamentForm } from "./forms";
import { TournamentPagination } from "./components";
export const dynamic = "force-dynamic";
export default async function TournamentsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; archived?: string }>;
}) {
  const params = await searchParams;
  const archived = params.archived === "true";
  const result = await getTournamentList(params.page, archived);
  return (
    <div className="stack">
      <div className="page-heading">
        <h1>대회</h1>
        <Link href={archived ? "/tournaments" : "/tournaments?archived=true"}>
          {archived ? "현재 대회" : "보관된 대회"}
        </Link>
      </div>
      {!result.total && (
        <p className="card">
          {archived ? "보관된 대회가 없습니다." : "등록된 대회가 없습니다."}
        </p>
      )}
      {result.tournaments.map((t) => (
        <article className="card" key={t.id}>
          <h2>
            <Link href={`/tournaments/${t.id}`}>{t.name}</Link>
          </h2>
          <p>
            {t.startsOn} ~ {t.endsOn ?? "종료일 미정"}
          </p>
          <p>
            {TOURNAMENT_STATE_LABELS[t.status]} · {t.teamCount}팀
            {t.archivedAt && " · 보관됨"}
          </p>
        </article>
      ))}
      <TournamentPagination
        page={result.page}
        pageCount={result.pageCount}
        href={archived ? "/tournaments?archived=true" : "/tournaments"}
      />
      {canManage(result.role) && (
        <section className="card stack">
          <h2>대회 만들기</h2>
          <TournamentForm />
        </section>
      )}
    </div>
  );
}
