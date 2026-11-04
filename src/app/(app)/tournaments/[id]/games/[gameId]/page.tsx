import Link from "next/link";
import { notFound } from "next/navigation";
import { getTournament, getTournamentReplayOptions } from "@/lib/tournaments";
import { getTournamentGame } from "@/lib/tournament-games";
import { assertSession } from "@/lib/session";
import { canManage } from "@/lib/capabilities";
import { playedAtSourceLabel } from "@/lib/game-date";
import type { TournamentReplayContext } from "@/lib/tournament-replay-input";
import { GameCorrectionForm, GameStateForm } from "../../../game-forms";
import { TournamentFeedbackProvider } from "../../../form-feedback";
export const dynamic = "force-dynamic";
export default async function TournamentGamePage({
  params,
}: {
  params: Promise<{ id: string; gameId: string }>;
}) {
  const { id, gameId } = await params;
  const actor = await assertSession();
  const [tournament, game] = await Promise.all([
    getTournament(id),
    getTournamentGame(id, gameId),
  ]);
  if (!tournament || !game) notFound();
  const manage = canManage(actor.role) && !tournament.archivedAt;
  const context = {
    tournamentId: id,
    kind: game.kind,
    playedAt: game.playedAt,
    blue: {
      kind: game.blueKind,
      teamId: game.blueTeamId,
      rosterId: game.blueRosterId,
    },
    red: {
      kind: game.redKind,
      teamId: game.redTeamId,
      rosterId: game.redRosterId,
    },
  } as TournamentReplayContext;
  return (
    <div className="stack">
      <Link href={`/tournaments/${id}/games?kind=${game.kind}`}>
        {tournament.name} 경기 목록
      </Link>
      <h1>
        {game.blueName} vs {game.redName}
      </h1>
      <p>
        {game.kind === "official" ? "공식 경기" : "스크림"} · {game.playedAt} ·{" "}
        {game.reviewState === "pending_review" ? "검토 대기" : "확정"}
        {game.excludedAt && " · 제외됨"}
      </p>
      <p className="muted">
        원본 추정 날짜: {game.originalPlayedAt} (
        {playedAtSourceLabel(game.originalPlayedAtSource)}) · 플레이 시간:{" "}
        {game.durationMs === null
          ? "정보 없음"
          : `${Math.round(game.durationMs / 60000)}분`}
      </p>
      {game.reviewReasons.length > 0 && (
        <section className="card">
          <h2>확인할 사항</h2>
          <ul>
            {game.reviewReasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
          {manage && <Link href="/admin">계정 연결 관리</Link>}
        </section>
      )}
      {[100, 200].map((side) => (
        <section className="card stack" key={side}>
          <h2>
            {side === 100 ? game.blueName : game.redName} ·{" "}
            {side === 100 ? "블루" : "레드"}
            {game.winningTeam === side
              ? " · 승리"
              : game.winningTeam
                ? " · 패배"
                : ""}
          </h2>
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>출전자</th>
                  <th>챔피언</th>
                  <th>실제 포지션</th>
                  <th>K / D / A</th>
                  <th>골드</th>
                </tr>
              </thead>
              <tbody>
                {game.participants
                  .filter((p) => p.team === side)
                  .map((p) => (
                    <tr key={p.id}>
                      <td>{p.displayName}</td>
                      <td>{p.champion ?? "정보 없음"}</td>
                      <td>{p.position ?? "정보 없음"}</td>
                      <td>
                        {p.kills ?? "—"} / {p.deaths ?? "—"} /{" "}
                        {p.assists ?? "—"}
                      </td>
                      <td>{p.goldEarned ?? "—"}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      {manage && (
        <TournamentFeedbackProvider>
          <section className="card stack">
            <h2>검토·제외 관리</h2>
            <GameStateForm key={game.revision} game={game} />
          </section>
          <section className="card stack">
            <h2>경기 정보 정정</h2>
            <GameCorrectionForm
              key={game.revision}
              game={game}
              initial={context}
              teams={await getTournamentReplayOptions(
                id,
                [game.blueTeamId, game.redTeamId].filter(
                  (value): value is string => value !== null,
                ),
              )}
            />
          </section>
        </TournamentFeedbackProvider>
      )}
    </div>
  );
}
