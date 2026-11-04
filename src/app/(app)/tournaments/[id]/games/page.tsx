import Link from "next/link";
import { notFound } from "next/navigation";
import { getTournament } from "@/lib/tournaments";
import {
  getTournamentGames,
  tournamentTeamStats,
} from "@/lib/tournament-games";
import { assertSession } from "@/lib/session";
import { canManage, canUpload } from "@/lib/capabilities";
import { TournamentPagination } from "../../components";
export const dynamic = "force-dynamic";
export default async function TournamentGamesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ kind?: string; visibility?: string; page?: string }>;
}) {
  const { id } = await params,
    query = await searchParams;
  const actor = await assertSession();
  const tournament = await getTournament(id);
  if (!tournament) notFound();
  const kind = query.kind === "scrim" ? "scrim" : "official";
  const visibility =
    query.visibility === "pending" && canUpload(actor.role)
      ? "pending"
      : query.visibility === "excluded" && canManage(actor.role)
        ? "excluded"
        : "active";
  const [result, stats] = await Promise.all([
    getTournamentGames(id, kind, visibility, query.page),
    tournamentTeamStats(id, kind),
  ]);
  const href = `/tournaments/${id}/games`;
  return (
    <div className="stack">
      <Link href={`/tournaments/${id}`}>{tournament.name}</Link>
      <h1>{kind === "official" ? "공식 경기" : "스크림"}</h1>
      <nav className="upload-actions" aria-label="경기 유형">
        <Link href={`${href}?kind=official`}>공식 경기</Link>
        <Link href={`${href}?kind=scrim`}>스크림</Link>
        {canUpload(actor.role) && (
          <Link href={`/tournaments/${id}/upload`}>리플레이 등록</Link>
        )}
      </nav>
      <nav className="upload-actions" aria-label="경기 상태">
        <Link href={`${href}?kind=${kind}`}>확정 경기</Link>
        {kind === "official" && canUpload(actor.role) && (
          <Link href={`${href}?kind=official&visibility=pending`}>
            {canManage(actor.role) ? "검토 대기" : "내 제출 결과"}
          </Link>
        )}
        {canManage(actor.role) && (
          <Link href={`${href}?kind=${kind}&visibility=excluded`}>
            제외된 경기
          </Link>
        )}
      </nav>
      {!result.total && <p className="card">표시할 경기가 없습니다.</p>}
      {result.games.map((g) => (
        <article className="card stack" key={g.id}>
          <h2>
            <Link href={`${href}/${g.id}`}>
              {g.blueName} vs {g.redName}
            </Link>
          </h2>
          <p>
            {g.playedAt} ·{" "}
            {g.reviewState === "pending_review" ? "검토 대기" : "확정"}
            {g.excludedAt && " · 제외됨"} ·{" "}
            {g.winningTeam === 100
              ? "블루 승"
              : g.winningTeam === 200
                ? "레드 승"
                : "승패 정보 없음"}
          </p>
          {[100, 200].map((side) => (
            <p key={side}>
              <strong>{side === 100 ? "블루" : "레드"}</strong>{" "}
              {g.participants
                .filter((p) => p.team === side)
                .map((p) => p.displayName)
                .join(" · ")}
            </p>
          ))}
        </article>
      ))}
      <TournamentPagination
        page={result.page}
        pageCount={result.pageCount}
        href={`${href}?kind=${kind}&visibility=${visibility}`}
      />
      <section className="card stack">
        <h2>{kind === "official" ? "공식 경기" : "스크림"} 팀 성적</h2>
        <p className="muted">확정된 비제외 경기만 집계합니다.</p>
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>팀</th>
                <th>경기</th>
                <th>승리</th>
              </tr>
            </thead>
            <tbody>
              {stats.map((s) => (
                <tr key={s.id}>
                  <td>{s.name}</td>
                  <td>{s.games}</td>
                  <td>{s.wins}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
