import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, lt, gt, or } from "drizzle-orm";
import {
  members,
  tournaments,
  tournamentTeams,
  tournamentTeamRosters,
  tournamentTeamMembers,
  tournamentGames,
} from "@/db/schema";
import {
  appendAudit,
  withActorTransaction,
  type DbTransaction,
} from "@/lib/audit";
import { assertAdmin } from "@/lib/session";
import { isUuid } from "@/lib/validation";
import {
  rosterInput,
  tournamentInput,
  TournamentInputError,
  type RosterInput,
} from "@/lib/tournament-input";

export function requireTournamentId(id: unknown): asserts id is string {
  if (!isUuid(id)) throw new TournamentInputError("대상 정보를 확인하세요.");
}
export async function lockTournament(
  tx: DbTransaction,
  id: string,
  allowArchived = false,
) {
  requireTournamentId(id);
  const [row] = await tx
    .select()
    .from(tournaments)
    .where(eq(tournaments.id, id))
    .for("update");
  if (!row) throw new TournamentInputError("대회를 찾을 수 없습니다.");
  if (row.archivedAt && !allowArchived)
    throw new TournamentInputError("보관된 대회를 먼저 복원하세요.");
  return row;
}
export async function saveTournament(
  id: string | null,
  input: Parameters<typeof tournamentInput>[0],
) {
  const actor = await assertAdmin();
  const values = tournamentInput(input);
  return withActorTransaction(actor, async (tx, changes) => {
    const before = id ? await lockTournament(tx, id) : undefined;
    if (id) {
      const conflicting = await tx
        .select({ id: tournamentGames.id })
        .from(tournamentGames)
        .where(
          and(
            eq(tournamentGames.tournamentId, id),
            eq(tournamentGames.kind, "official"),
            eq(tournamentGames.reviewState, "confirmed"),
            isNull(tournamentGames.excludedAt),
            or(
              lt(tournamentGames.playedAt, values.startsOn),
              values.endsOn
                ? gt(tournamentGames.playedAt, values.endsOn)
                : undefined,
            ),
          ),
        )
        .limit(1);
      if (conflicting.length)
        throw new TournamentInputError(
          "확정된 공식 경기가 새 기간 밖에 있습니다. 해당 경기의 날짜를 정정하거나 재검토하세요.",
        );
    }
    const [row] = id
      ? await tx
          .update(tournaments)
          .set({ ...values, updatedAt: new Date() })
          .where(eq(tournaments.id, id))
          .returning()
      : await tx.insert(tournaments).values(values).returning();
    await appendAudit(tx, actor, {
      action: id ? "tournament.updated" : "tournament.created",
      targetType: "tournament",
      targetId: row.id,
      before: before && {
        name: before.name,
        startsOn: before.startsOn,
        endsOn: before.endsOn,
        status: before.status,
      },
      after: values,
    });
    changes.add("tournaments");
    return row.id;
  });
}
export async function setTournamentArchived(id: string, archived: boolean) {
  const actor = await assertAdmin();
  if (typeof archived !== "boolean")
    throw new TournamentInputError("보관 여부를 확인하세요.");
  return withActorTransaction(actor, async (tx, changes) => {
    const before = await lockTournament(tx, id, true);
    if (Boolean(before.archivedAt) === archived) return;
    const archivedAt = archived ? new Date() : null;
    await tx
      .update(tournaments)
      .set({ archivedAt, updatedAt: new Date() })
      .where(eq(tournaments.id, id));
    await appendAudit(tx, actor, {
      action: archived ? "tournament.archived" : "tournament.restored",
      targetType: "tournament",
      targetId: id,
      before: { archivedAt: before.archivedAt?.toISOString() ?? null },
      after: { archivedAt: archivedAt?.toISOString() ?? null },
    });
    changes.add("tournaments");
  });
}
async function insertRoster(
  tx: DbTransaction,
  teamId: string,
  id: string,
  version: number,
  input: RosterInput,
) {
  // Deterministic member order agrees with deletion/linking. Hold through commit.
  const selected = await tx
    .select({ id: members.id, name: members.name })
    .from(members)
    .where(
      inArray(
        members.id,
        input.players.map((p) => p.memberId),
      ),
    )
    .orderBy(members.id)
    .for("share");
  if (selected.length !== 5)
    throw new TournamentInputError(
      "삭제된 모임원이 있습니다. 유효한 모임원 5명을 다시 선택하세요.",
    );
  const names = new Map(selected.map((m) => [m.id, m.name]));
  await tx
    .insert(tournamentTeamRosters)
    .values({ id, teamId, version, captainPosition: input.captainPosition });
  await tx.insert(tournamentTeamMembers).values(
    input.players.map((p) => ({
      rosterId: id,
      ...p,
      memberIdSnapshot: p.memberId,
      memberNameSnapshot: names.get(p.memberId)!,
    })),
  );
}
export async function saveTournamentTeam(
  tournamentId: string,
  teamId: string | null,
  revision: number | null,
  raw: unknown,
) {
  const actor = await assertAdmin();
  const input = rosterInput(raw);
  if (teamId) requireTournamentId(teamId);
  return withActorTransaction(actor, async (tx, changes) => {
    await lockTournament(tx, tournamentId);
    const id = teamId ?? randomUUID();
    const [before] = teamId
      ? await tx
          .select()
          .from(tournamentTeams)
          .where(
            and(
              eq(tournamentTeams.id, id),
              eq(tournamentTeams.tournamentId, tournamentId),
            ),
          )
          .for("update")
      : [];
    if (teamId && !before)
      throw new TournamentInputError("팀을 찾을 수 없습니다.");
    if (before?.archivedAt)
      throw new TournamentInputError("보관된 팀을 먼저 복원하세요.");
    if (before && before.revision !== revision)
      throw new TournamentInputError(
        "다른 관리자가 수정했습니다. 새로고침한 뒤 명단을 다시 확인하세요.",
      );
    const nextVersion = (before?.revision ?? 0) + 1;
    const currentRosterId = randomUUID();
    if (!before)
      await tx
        .insert(tournamentTeams)
        .values({ id, tournamentId, name: input.name, currentRosterId });
    await insertRoster(tx, id, currentRosterId, nextVersion, input);
    if (before)
      await tx
        .update(tournamentTeams)
        .set({ name: input.name, currentRosterId, revision: nextVersion })
        .where(eq(tournamentTeams.id, id));
    await appendAudit(tx, actor, {
      action: before ? "tournament.team_updated" : "tournament.team_created",
      targetType: "tournament_team",
      targetId: id,
      before: before && {
        name: before.name,
        rosterId: before.currentRosterId,
        revision: before.revision,
      },
      after: {
        tournamentId,
        name: input.name,
        rosterId: currentRosterId,
        revision: nextVersion,
        captainPosition: input.captainPosition,
      },
    });
    changes.add("tournaments");
    return id;
  });
}
export async function setTournamentTeamArchived(
  tournamentId: string,
  teamId: string,
  archived: boolean,
) {
  const actor = await assertAdmin();
  requireTournamentId(teamId);
  if (typeof archived !== "boolean")
    throw new TournamentInputError("보관 여부를 확인하세요.");
  return withActorTransaction(actor, async (tx, changes) => {
    await lockTournament(tx, tournamentId);
    const [before] = await tx
      .select()
      .from(tournamentTeams)
      .where(
        and(
          eq(tournamentTeams.id, teamId),
          eq(tournamentTeams.tournamentId, tournamentId),
        ),
      )
      .for("update");
    if (!before) throw new TournamentInputError("팀을 찾을 수 없습니다.");
    if (Boolean(before.archivedAt) === archived) return;
    const archivedAt = archived ? new Date() : null;
    await tx
      .update(tournamentTeams)
      .set({ archivedAt, revision: before.revision + 1 })
      .where(eq(tournamentTeams.id, teamId));
    await appendAudit(tx, actor, {
      action: archived
        ? "tournament.team_archived"
        : "tournament.team_restored",
      targetType: "tournament_team",
      targetId: teamId,
      before: { archivedAt: before.archivedAt?.toISOString() ?? null },
      after: { tournamentId, archivedAt: archivedAt?.toISOString() ?? null },
    });
    changes.add("tournaments");
  });
}
