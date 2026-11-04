import Link from "next/link";
import { notFound } from "next/navigation";
import { getTournament, getTournamentTeams } from "@/lib/tournaments";
import { assertSession } from "@/lib/session";
import { canManage } from "@/lib/capabilities";
import { TOURNAMENT_STATE_LABELS } from "@/lib/tournament-input";
import { ArchiveForm, TournamentForm } from "../forms";
import { RosterTable, TournamentPagination } from "../components";
export const dynamic = "force-dynamic";
export default async function TournamentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string; archived?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const actor = await assertSession();
  const tournament = await getTournament(id);
  if (!tournament) notFound();
  const archived = query.archived === "true";
  const result = await getTournamentTeams(id, query.page, archived);
  const manage = canManage(actor.role);
  return (
    <div className="stack">
      <nav className="upload-actions" aria-label="대회 메뉴">
        <Link href={`/tournaments/${id}/games?kind=official`}>공식 경기</Link>
        <Link href={`/tournaments/${id}/games?kind=scrim`}>스크림</Link>
      </nav>
      <Link href="/tournaments">대회 목록</Link>
      <h1>{tournament.name}</h1>
      <p>
        {tournament.startsOn} ~ {tournament.endsOn ?? "종료일 미정"} ·{" "}
        {TOURNAMENT_STATE_LABELS[tournament.status]}
        {tournament.archivedAt && " · 보관됨"}
      </p>
      <div className="page-heading">
        <h2>팀 명단</h2>
        <Link href={`/tournaments/${id}${archived ? "" : "?archived=true"}`}>
          {archived ? "현재 팀" : "보관된 팀"}
        </Link>
      </div>
      {manage && !tournament.archivedAt && (
        <Link className="button" href={`/tournaments/${id}/teams/new`}>
          5인 팀 등록
        </Link>
      )}
      {!result.total && <p className="card">표시할 팀이 없습니다.</p>}
      {result.teams.map((team) => (
        <section className="card stack" key={team.id}>
          <h3>
            <Link href={`/tournaments/${id}/teams/${team.id}`}>
              {team.name}
            </Link>
          </h3>
          <RosterTable
            players={team.players}
            captainPosition={team.captainPosition}
          />
        </section>
      ))}
      <TournamentPagination
        page={result.page}
        pageCount={result.pageCount}
        href={`/tournaments/${id}${archived ? "?archived=true" : ""}`}
      />
      {manage && (
        <section className="card stack">
          <h2>대회 관리</h2>
          {!tournament.archivedAt && <TournamentForm initial={tournament} />}
          <ArchiveForm
            tournamentId={id}
            archived={Boolean(tournament.archivedAt)}
          />
        </section>
      )}
    </div>
  );
}
