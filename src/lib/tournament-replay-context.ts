import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import {
  pendingUploads,
  tournamentTeams,
  tournamentTeamRosters,
} from "@/db/schema";
import type { DbTransaction } from "@/lib/audit";
import { TournamentInputError } from "@/lib/tournament-input";
import { lockTournament } from "@/lib/tournament-mutations";
import {
  tournamentReplayContext,
  type TournamentReplayContext,
} from "@/lib/tournament-replay-input";
import type { Actor } from "@/lib/auth";
import { matchesUploadActor } from "@/lib/upload-actor";
import { ForbiddenError } from "@/lib/auth-errors";
import { lockReplayPolicy } from "@/lib/replay-policy";

export function assertOfficialPeriod(
  context: Pick<TournamentReplayContext, "kind" | "playedAt">,
  tournament: { startsOn: string; endsOn: string | null },
) {
  if (
    context.kind === "official" &&
    (context.playedAt < tournament.startsOn ||
      (tournament.endsOn && context.playedAt > tournament.endsOn))
  )
    throw new TournamentInputError(
      "공식 경기 날짜가 대회 기간 밖입니다. 날짜를 정정하거나 검토 상태로 되돌리세요.",
    );
}
export async function lockReplayContext(
  tx: DbTransaction,
  raw: TournamentReplayContext,
  submission = true,
) {
  const context = tournamentReplayContext(raw);
  if (submission) await lockReplayPolicy(tx, true);
  const tournament = await lockTournament(tx, context.tournamentId);
  if (submission && tournament.status === "cancelled")
    throw new TournamentInputError("취소된 대회에는 등록할 수 없습니다.");
  assertOfficialPeriod(context, tournament);
  const ids = [context.blue.teamId, context.red.teamId]
    .filter((id): id is string => id !== null)
    .sort();
  const teams = await tx
    .select()
    .from(tournamentTeams)
    .where(
      and(
        inArray(tournamentTeams.id, ids),
        eq(tournamentTeams.tournamentId, context.tournamentId),
      ),
    )
    .orderBy(tournamentTeams.id)
    .for("share");
  if (teams.length !== ids.length || teams.some((t) => t.archivedAt))
    throw new TournamentInputError(
      "같은 대회의 보관되지 않은 팀을 선택하세요.",
    );
  for (const side of [context.blue, context.red]) {
    if (side.kind !== "registered") continue;
    const [roster] = await tx
      .select({ id: tournamentTeamRosters.id })
      .from(tournamentTeamRosters)
      .where(
        and(
          eq(tournamentTeamRosters.id, side.rosterId),
          eq(tournamentTeamRosters.teamId, side.teamId),
        ),
      );
    if (!roster)
      throw new TournamentInputError("해당 팀의 명단 버전을 선택하세요.");
  }
  return {
    context,
    tournament,
    blueName:
      teams.find((t) => t.id === context.blue.teamId)?.name ?? "스크림 대항팀",
    redName:
      teams.find((t) => t.id === context.red.teamId)?.name ?? "스크림 대항팀",
  };
}
export async function lockTournamentUpload(
  tx: DbTransaction,
  uploadId: string,
  actor: Actor,
  expected: TournamentReplayContext,
) {
  const [pending] = await tx
    .select()
    .from(pendingUploads)
    .where(eq(pendingUploads.id, uploadId))
    .for("update");
  if (
    !pending ||
    pending.state !== "processing" ||
    pending.expiresAt.getTime() <= Date.now() ||
    !matchesUploadActor(pending, actor) ||
    !pending.tournamentContext ||
    JSON.stringify(tournamentReplayContext(pending.tournamentContext)) !==
      JSON.stringify(tournamentReplayContext(expected))
  )
    throw new ForbiddenError();
  return pending;
}
