import "server-only";
import {
  and,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  sql,
} from "drizzle-orm";
import { db } from "@/db";
import {
  members,
  riotAccounts,
  tournamentGames,
  tournamentGameParticipants,
  tournamentTeamMembers,
} from "@/db/schema";
import { assertAdmin, assertSession, ForbiddenError } from "@/lib/session";
import { canManage, canUpload } from "@/lib/capabilities";
import {
  appendAudit,
  withActorTransaction,
  type DbTransaction,
} from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { isUuid, parsePageNumber } from "@/lib/validation";
import {
  POSITIONS,
  TournamentInputError,
  tournamentText,
} from "@/lib/tournament-input";
import { lockTournament } from "@/lib/tournament-mutations";
import {
  assertOfficialPeriod,
  lockReplayContext,
} from "@/lib/tournament-replay-context";
import {
  tournamentReplayContext,
  type TournamentReplayContext,
} from "@/lib/tournament-replay-input";
import { cachedQuery } from "@/lib/query-cache";
import { prepareCache } from "@/lib/cache-context";
import { retryRolledBackTransaction } from "@/lib/ingest";

type Game = typeof tournamentGames.$inferSelect;
export function canReadTournamentGame(
  actor: Actor,
  game: Pick<Game, "reviewState" | "excludedAt" | "submittedBy">,
) {
  return (
    canManage(actor.role) ||
    (!game.excludedAt &&
      (game.reviewState === "confirmed" ||
        (canUpload(actor.role) && game.submittedBy === actor.accountId)))
  );
}
function projectGame(game: Game) {
  return {
    id: game.id,
    tournamentId: game.tournamentId,
    kind: game.kind,
    playedAt: game.playedAt,
    originalPlayedAt: game.originalPlayedAt,
    originalPlayedAtSource: game.originalPlayedAtSource,
    reviewState: game.reviewState,
    revision: game.revision,
    excludedAt: game.excludedAt?.toISOString() ?? null,
    blueKind: game.blueKind,
    blueTeamId: game.blueTeamId,
    blueRosterId: game.blueRosterId,
    blueName: game.blueName,
    redKind: game.redKind,
    redTeamId: game.redTeamId,
    redRosterId: game.redRosterId,
    redName: game.redName,
    durationMs: game.durationMs,
    gameVersion: game.gameVersion,
    winningTeam: game.winningTeam,
  };
}
async function participantsFor(ids: string[]) {
  if (!ids.length) return [];
  return db
    .select({
      id: tournamentGameParticipants.id,
      gameId: tournamentGameParticipants.gameId,
      team: tournamentGameParticipants.team,
      riotAccountId: tournamentGameParticipants.riotAccountId,
      gameName: riotAccounts.gameName,
      tagLine: riotAccounts.tagLine,
      memberId: riotAccounts.memberId,
      memberName: members.name,
      memberIdSnapshot: tournamentGameParticipants.memberIdSnapshot,
      memberNameSnapshot: tournamentGameParticipants.memberNameSnapshot,
      position: tournamentGameParticipants.position,
      champion: tournamentGameParticipants.champion,
      kills: tournamentGameParticipants.kills,
      deaths: tournamentGameParticipants.deaths,
      assists: tournamentGameParticipants.assists,
      goldEarned: tournamentGameParticipants.goldEarned,
      win: tournamentGameParticipants.win,
    })
    .from(tournamentGameParticipants)
    .innerJoin(
      riotAccounts,
      eq(riotAccounts.id, tournamentGameParticipants.riotAccountId),
    )
    .leftJoin(members, eq(members.id, riotAccounts.memberId))
    .where(inArray(tournamentGameParticipants.gameId, ids));
}
function projectPlayers(
  game: Game,
  rows: Awaited<ReturnType<typeof participantsFor>>,
) {
  return rows
    .filter((p) => p.gameId === game.id)
    .sort((a, b) => {
      const rank = (position: string | null) => {
        const i = POSITIONS.findIndex((p) => p === position);
        return i < 0 ? POSITIONS.length : i;
      };
      return (
        a.team - b.team ||
        rank(a.position) - rank(b.position) ||
        a.id.localeCompare(b.id)
      );
    })
    .map((p) => ({
      id: p.id,
      team: p.team,
      position: p.position,
      champion: p.champion,
      kills: p.kills,
      deaths: p.deaths,
      assists: p.assists,
      goldEarned: p.goldEarned,
      win: p.win,
      displayName:
        game.kind === "official" && game.reviewState === "confirmed"
          ? (p.memberNameSnapshot ?? p.gameName)
          : (p.memberName ??
            (p.tagLine ? `${p.gameName}#${p.tagLine}` : p.gameName)),
    }));
}
export async function officialReview(
  game: Game,
  reader: Pick<DbTransaction, "select"> = db,
  lock = false,
) {
  if (game.kind !== "official")
    return {
      reasons: [] as string[],
      mappings: [] as {
        id: string;
        rosterMemberId: string;
        memberIdSnapshot: string;
        memberNameSnapshot: string;
      }[],
    };
  const slots = await reader
    .select()
    .from(tournamentTeamMembers)
    .where(
      inArray(tournamentTeamMembers.rosterId, [
        game.blueRosterId!,
        game.redRosterId!,
      ]),
    );
  const memberIds = [
    ...new Set(slots.flatMap((s) => (s.memberId ? [s.memberId] : []))),
  ].sort();
  let memberQuery = reader
    .select({ id: members.id, name: members.name })
    .from(members)
    .where(
      inArray(
        members.id,
        memberIds.length ? memberIds : ["00000000-0000-0000-0000-000000000000"],
      ),
    )
    .orderBy(members.id)
    .$dynamic();
  if (lock) memberQuery = memberQuery.for("share");
  const memberRows = await memberQuery;
  const players = await reader
    .select()
    .from(tournamentGameParticipants)
    .where(eq(tournamentGameParticipants.gameId, game.id));
  let accountQuery = reader
    .select({ id: riotAccounts.id, memberId: riotAccounts.memberId })
    .from(riotAccounts)
    .where(
      inArray(
        riotAccounts.id,
        players.map((p) => p.riotAccountId),
      ),
    )
    .orderBy(riotAccounts.id)
    .$dynamic();
  if (lock) accountQuery = accountQuery.for("share");
  const accounts = await accountQuery;
  const reasons: string[] = [];
  const mappings: {
    id: string;
    rosterMemberId: string;
    memberIdSnapshot: string;
    memberNameSnapshot: string;
  }[] = [];
  const seen = new Set<string>();
  for (const team of [100, 200]) {
    if (players.filter((p) => p.team === team).length !== 5)
      reasons.push(
        `${team === 100 ? "블루" : "레드"} 진영 출전자가 5명이 아닙니다.`,
      );
    const rosterId = team === 100 ? game.blueRosterId : game.redRosterId;
    for (const p of players.filter((p) => p.team === team)) {
      const account = accounts.find((a) => a.id === p.riotAccountId);
      const slot = slots.find(
        (s) =>
          s.rosterId === rosterId &&
          s.memberId !== null &&
          s.memberId === account?.memberId,
      );
      const member = memberRows.find((m) => m.id === account?.memberId);
      if (!slot || !member) {
        reasons.push("미연결 계정 또는 선택 명단과 다른 출전자가 있습니다.");
        continue;
      }
      if (seen.has(member.id))
        reasons.push("동일 모임원이 한 경기에 중복 출전합니다.");
      seen.add(member.id);
      mappings.push({
        id: p.id,
        rosterMemberId: slot.id,
        memberIdSnapshot: member.id,
        memberNameSnapshot: member.name,
      });
    }
  }
  return { reasons: [...new Set(reasons)], mappings };
}
export async function getTournamentGame(tournamentId: string, gameId: string) {
  const actor = await assertSession();
  if (!isUuid(tournamentId) || !isUuid(gameId)) return null;
  const context = await prepareCache(["tournaments", "members", "accounts"]);
  return cachedQuery(
    {
      query: "tournament-game-v1",
      role: actor.role,
      args: [tournamentId, gameId, actor.accountId],
      policy: "detail",
    },
    async () => {
      const [game] = await db
        .select()
        .from(tournamentGames)
        .where(
          and(
            eq(tournamentGames.id, gameId),
            eq(tournamentGames.tournamentId, tournamentId),
          ),
        );
      if (!game || !canReadTournamentGame(actor, game)) return null;
      const players = await participantsFor([game.id]);
      const review =
        game.kind === "official" && game.reviewState === "pending_review"
          ? await officialReview(game)
          : { reasons: [] };
      return {
        ...projectGame(game),
        participants: projectPlayers(game, players),
        reviewReasons: review.reasons,
      };
    },
    context,
  );
}
export async function tournamentUploadResult(
  actor: Actor,
  result: { gameId: string; duplicate: boolean },
  uploadId: string,
) {
  const [game] = await db
    .select()
    .from(tournamentGames)
    .where(eq(tournamentGames.id, result.gameId));
  if (!game || !canReadTournamentGame(actor, game))
    return { uploadId, duplicate: result.duplicate };
  return {
    uploadId,
    gameId: game.id,
    duplicate: result.duplicate,
    gamePath: `/tournaments/${game.tournamentId}/games/${game.id}`,
    reviewState: game.reviewState,
  };
}
export async function getTournamentGames(
  tournamentId: string,
  kind: "official" | "scrim",
  visibility: "active" | "pending" | "excluded",
  requested?: string | string[],
) {
  const actor = await assertSession();
  if (!isUuid(tournamentId))
    throw new TournamentInputError("대회를 확인하세요.");
  if (visibility === "excluded" && !canManage(actor.role))
    throw new ForbiddenError();
  if (visibility === "pending" && !canUpload(actor.role))
    throw new ForbiddenError();
  const context = await prepareCache(["tournaments", "members", "accounts"]);
  const where = and(
    eq(tournamentGames.tournamentId, tournamentId),
    eq(tournamentGames.kind, kind),
    visibility === "excluded"
      ? isNotNull(tournamentGames.excludedAt)
      : isNull(tournamentGames.excludedAt),
    visibility === "excluded"
      ? undefined
      : eq(
          tournamentGames.reviewState,
          visibility === "pending" ? "pending_review" : "confirmed",
        ),
    visibility === "pending" && !canManage(actor.role)
      ? eq(tournamentGames.submittedBy, actor.accountId)
      : undefined,
  );
  const total = await cachedQuery(
    {
      query: "tournament-game-count-v1",
      role: actor.role,
      args: [tournamentId, kind, visibility, actor.accountId],
      policy: "list",
    },
    async () => {
      const [row] = await db
        .select({ total: count() })
        .from(tournamentGames)
        .where(where);
      return row.total;
    },
    context,
  );
  const pageCount = Math.max(1, Math.ceil(total / 10));
  const page = Math.min(parsePageNumber(requested), pageCount);
  return cachedQuery(
    {
      query: "tournament-games-v2",
      role: actor.role,
      args: [tournamentId, kind, visibility, page, actor.accountId],
      policy: "list",
      admit: page <= 20,
    },
    async () => {
      const rows = await db
        .select()
        .from(tournamentGames)
        .where(where)
        .orderBy(
          desc(tournamentGames.playedAt),
          desc(tournamentGames.uploadedAt),
          desc(tournamentGames.id),
        )
        .limit(10)
        .offset((page - 1) * 10);
      const players = await participantsFor(rows.map((g) => g.id));
      return {
        page,
        pageCount,
        total,
        games: rows.map((g) => ({
          ...projectGame(g),
          participants: projectPlayers(g, players),
        })),
      };
    },
    context,
  );
}
function contextFromGame(game: Game): TournamentReplayContext {
  return tournamentReplayContext({
    tournamentId: game.tournamentId,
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
  });
}
export async function mutateTournamentGame(
  tournamentId: string,
  gameId: string,
  revision: number,
  action: "confirm" | "reopen" | "exclude" | "restore" | "correct",
  input?: unknown,
  reason?: string,
) {
  const actor = await assertAdmin();
  if (!isUuid(gameId)) throw new TournamentInputError("경기를 확인하세요.");
  const mutate = () =>
    withActorTransaction(actor, async (tx, changes) => {
      const tournament = await lockTournament(tx, tournamentId);
      const [game] = await tx
        .select()
        .from(tournamentGames)
        .where(
          and(
            eq(tournamentGames.id, gameId),
            eq(tournamentGames.tournamentId, tournamentId),
          ),
        )
        .for("update");
      if (!game) throw new TournamentInputError("경기를 찾을 수 없습니다.");
      if (game.revision !== revision)
        throw new TournamentInputError(
          "다른 관리자가 수정했습니다. 새로고침하세요.",
        );
      const update: Partial<typeof tournamentGames.$inferInsert> = {
        revision: revision + 1,
      };
      if (action === "confirm") {
        if (game.kind !== "official" || game.reviewState !== "pending_review")
          throw new TournamentInputError(
            "검토 중인 공식 경기만 확정할 수 있습니다.",
          );
        const names = await lockReplayContext(tx, contextFromGame(game), false);
        const review = await officialReview(game, tx, true);
        if (review.reasons.length)
          throw new TournamentInputError(review.reasons.join(" "));
        for (const { id, ...snapshot } of review.mappings)
          await tx
            .update(tournamentGameParticipants)
            .set(snapshot)
            .where(eq(tournamentGameParticipants.id, id));
        Object.assign(update, {
          reviewState: "confirmed",
          blueName: names.blueName,
          redName: names.redName,
        });
      } else if (action === "reopen" || action === "correct") {
        tournamentText(reason, "정정 사유");
        if (action === "reopen") {
          if (game.kind !== "official")
            throw new TournamentInputError("공식 경기만 재검토할 수 있습니다.");
          update.reviewState = "pending_review";
        } else {
          const context = tournamentReplayContext(input);
          if (context.tournamentId !== tournamentId)
            throw new TournamentInputError("다른 대회로 이동할 수 없습니다.");
          const names = await lockReplayContext(tx, context, false);
          Object.assign(update, {
            kind: context.kind,
            playedAt: context.playedAt,
            reviewState:
              context.kind === "official" ? "pending_review" : "confirmed",
            blueKind: context.blue.kind,
            blueTeamId: context.blue.teamId,
            blueRosterId: context.blue.rosterId,
            blueName: names.blueName,
            redKind: context.red.kind,
            redTeamId: context.red.teamId,
            redRosterId: context.red.rosterId,
            redName: names.redName,
          });
        }
      } else if (action === "exclude")
        update.excludedAt = game.excludedAt ?? new Date();
      else if (action === "restore") {
        if (game.reviewState === "confirmed")
          assertOfficialPeriod(
            {
              kind: game.kind as "official" | "scrim",
              playedAt: game.playedAt,
            },
            tournament,
          );
        update.excludedAt = null;
      } else throw new TournamentInputError("지원하지 않는 변경입니다.");
      if (action === "reopen" || action === "correct")
        await tx
          .update(tournamentGameParticipants)
          .set({
            rosterMemberId: null,
            memberIdSnapshot: null,
            memberNameSnapshot: null,
          })
          .where(eq(tournamentGameParticipants.gameId, gameId));
      await tx
        .update(tournamentGames)
        .set(update)
        .where(eq(tournamentGames.id, gameId));
      await appendAudit(tx, actor, {
        action: `tournament.game_${action}`,
        targetType: "tournament_game",
        targetId: gameId,
        before: {
          kind: game.kind,
          blueKind: game.blueKind,
          blueTeamId: game.blueTeamId,
          blueRosterId: game.blueRosterId,
          redKind: game.redKind,
          redTeamId: game.redTeamId,
          redRosterId: game.redRosterId,
          reviewState: game.reviewState,
          excludedAt: game.excludedAt?.toISOString() ?? null,
          playedAtOverride: game.playedAt,
          revision: game.revision,
        },
        after: {
          gameId,
          gameDomain: "tournament",
          tournamentId,
          reviewState: update.reviewState ?? game.reviewState,
          kind: update.kind ?? game.kind,
          blueKind: update.blueKind ?? game.blueKind,
          blueTeamId:
            update.blueTeamId === undefined
              ? game.blueTeamId
              : update.blueTeamId,
          blueRosterId:
            update.blueRosterId === undefined
              ? game.blueRosterId
              : update.blueRosterId,
          redKind: update.redKind ?? game.redKind,
          redTeamId:
            update.redTeamId === undefined ? game.redTeamId : update.redTeamId,
          redRosterId:
            update.redRosterId === undefined
              ? game.redRosterId
              : update.redRosterId,
          playedAtOverride: update.playedAt ?? game.playedAt,
          excludedAt:
            update.excludedAt === undefined
              ? (game.excludedAt?.toISOString() ?? null)
              : (update.excludedAt?.toISOString() ?? null),
          revision: revision + 1,
          ...(reason ? { reason } : {}),
        },
      });
      changes.add("tournaments");
      changes.add("riot-eligibility");
    });
  return action === "confirm" ? retryRolledBackTransaction(mutate) : mutate();
}
export async function tournamentTeamStats(
  tournamentId: string,
  kind: "official" | "scrim",
) {
  await assertSession();
  if (!isUuid(tournamentId)) return [];
  const result = await db.execute(sql`
    select team.id, team.name, count(g.id)::int as games,
      count(g.id) filter (where (g.blue_team_id=team.id and g.winning_team=100) or (g.red_team_id=team.id and g.winning_team=200))::int as wins
    from tournament_teams team left join tournament_games g on g.tournament_id=team.tournament_id and g.kind=${kind}
      and g.review_state='confirmed' and g.excluded_at is null and (g.blue_team_id=team.id or g.red_team_id=team.id)
    where team.tournament_id=${tournamentId} and team.archived_at is null group by team.id, team.name order by team.name, team.id`);
  return result.rows as {
    id: string;
    name: string;
    games: number;
    wins: number;
  }[];
}
