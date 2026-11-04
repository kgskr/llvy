import "server-only";
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import { db } from "@/db";
import {
  members,
  tournaments,
  tournamentTeams,
  tournamentTeamRosters,
  tournamentTeamMembers,
} from "@/db/schema";
import { assertSession } from "@/lib/session";
import { canManage } from "@/lib/capabilities";
import { isUuid, parsePageNumber } from "@/lib/validation";
import { cachedQuery } from "@/lib/query-cache";
import { prepareCache } from "@/lib/cache-context";
import { POSITIONS } from "@/lib/tournament-input";

const projectTournament = (row: typeof tournaments.$inferSelect) => ({
  id: row.id,
  name: row.name,
  startsOn: row.startsOn,
  endsOn: row.endsOn,
  status: row.status,
  archivedAt: row.archivedAt?.toISOString() ?? null,
});
export async function getTournamentList(
  requested?: string | string[],
  archived = false,
) {
  const actor = await assertSession();
  const context = await prepareCache(["tournaments"]);
  const where = archived
    ? isNotNull(tournaments.archivedAt)
    : isNull(tournaments.archivedAt);
  const total = await cachedQuery(
    {
      query: "tournament-count-v1",
      role: actor.role,
      args: [archived],
      policy: "list",
    },
    async () => {
      const [row] = await db
        .select({ total: count() })
        .from(tournaments)
        .where(where);
      return row.total;
    },
    context,
  );
  const pageCount = Math.max(1, Math.ceil(total / 10));
  const page = Math.min(parsePageNumber(requested), pageCount);
  return cachedQuery(
    {
      query: "tournaments-v2",
      role: actor.role,
      args: [page, archived],
      policy: "list",
      admit: page <= 20,
    },
    async () => {
      const rows = await db
        .select()
        .from(tournaments)
        .where(where)
        .orderBy(desc(tournaments.startsOn), desc(tournaments.id))
        .limit(10)
        .offset((page - 1) * 10);
      const teamCounts = rows.length
        ? await db
            .select({
              tournamentId: tournamentTeams.tournamentId,
              total: count(),
            })
            .from(tournamentTeams)
            .where(
              and(
                inArray(
                  tournamentTeams.tournamentId,
                  rows.map((t) => t.id),
                ),
                isNull(tournamentTeams.archivedAt),
              ),
            )
            .groupBy(tournamentTeams.tournamentId)
        : [];
      const counts = new Map(teamCounts.map((t) => [t.tournamentId, t.total]));
      return {
        role: actor.role,
        page,
        pageCount,
        total,
        tournaments: rows.map((row) => ({
          ...projectTournament(row),
          teamCount: counts.get(row.id) ?? 0,
        })),
      };
    },
    context,
  );
}
export async function getTournament(id: string) {
  const actor = await assertSession();
  if (!isUuid(id)) return null;
  const context = await prepareCache(["tournaments"]);
  return cachedQuery(
    { query: "tournament-v1", role: actor.role, args: [id], policy: "detail" },
    async () => {
      const [row] = await db
        .select()
        .from(tournaments)
        .where(eq(tournaments.id, id));
      return row ? projectTournament(row) : null;
    },
    context,
  );
}
async function rosterPlayers(ids: string[], management: boolean) {
  if (!ids.length) return [];
  // Private fields are not selected for public roles, including on cache miss.
  const rows = await db
    .select({
      id: tournamentTeamMembers.id,
      rosterId: tournamentTeamMembers.rosterId,
      position: tournamentTeamMembers.position,
      memberId: tournamentTeamMembers.memberId,
      memberName: sql<string>`coalesce(${members.name}, ${tournamentTeamMembers.memberNameSnapshot})`,
      ...(management ? { comment: tournamentTeamMembers.comment } : {}),
    })
    .from(tournamentTeamMembers)
    .leftJoin(members, eq(members.id, tournamentTeamMembers.memberId))
    .where(inArray(tournamentTeamMembers.rosterId, ids));
  return rows.sort(
    (a, b) =>
      POSITIONS.indexOf(a.position as (typeof POSITIONS)[number]) -
      POSITIONS.indexOf(b.position as (typeof POSITIONS)[number]),
  );
}
export async function getTournamentTeams(
  tournamentId: string,
  requested?: string | string[],
  archived = false,
) {
  const actor = await assertSession();
  if (!isUuid(tournamentId))
    return { teams: [], page: 1, pageCount: 1, total: 0 };
  const context = await prepareCache(["tournaments", "members"]);
  const where = and(
    eq(tournamentTeams.tournamentId, tournamentId),
    archived
      ? isNotNull(tournamentTeams.archivedAt)
      : isNull(tournamentTeams.archivedAt),
  );
  const total = await cachedQuery(
    {
      query: "tournament-team-count-v1",
      role: actor.role,
      args: [tournamentId, archived],
      policy: "list",
    },
    async () => {
      const [row] = await db
        .select({ total: count() })
        .from(tournamentTeams)
        .where(where);
      return row.total;
    },
    context,
  );
  const pageCount = Math.max(1, Math.ceil(total / 10));
  const page = Math.min(parsePageNumber(requested), pageCount);
  return cachedQuery(
    {
      query: "tournament-teams-v2",
      role: actor.role,
      args: [tournamentId, page, archived],
      policy: "list",
      admit: page <= 20,
    },
    async () => {
      const rows = await db
        .select({
          team: tournamentTeams,
          captainPosition: tournamentTeamRosters.captainPosition,
        })
        .from(tournamentTeams)
        .innerJoin(
          tournamentTeamRosters,
          eq(tournamentTeamRosters.id, tournamentTeams.currentRosterId),
        )
        .where(where)
        .orderBy(asc(tournamentTeams.createdAt), asc(tournamentTeams.id))
        .limit(10)
        .offset((page - 1) * 10);
      const players = await rosterPlayers(
        rows.map((r) => r.team.currentRosterId),
        canManage(actor.role),
      );
      return {
        page,
        pageCount,
        total,
        teams: rows.map(({ team, captainPosition }) => ({
          id: team.id,
          name: team.name,
          tournamentId,
          revision: team.revision,
          currentRosterId: team.currentRosterId,
          archivedAt: team.archivedAt?.toISOString() ?? null,
          captainPosition,
          players: players.filter((p) => p.rosterId === team.currentRosterId),
        })),
      };
    },
    context,
  );
}
export async function getTournamentTeam(
  tournamentId: string,
  id: string,
  rosterId?: string,
  requested?: string | string[],
) {
  const actor = await assertSession();
  if (
    !isUuid(tournamentId) ||
    !isUuid(id) ||
    (rosterId !== undefined && !isUuid(rosterId))
  )
    return null;
  const context = await prepareCache(["tournaments", "members"]);
  const total = await cachedQuery(
    {
      query: "tournament-roster-count-v1",
      role: actor.role,
      args: [tournamentId, id],
      policy: "list",
    },
    async () => {
      const [row] = await db
        .select({ total: count() })
        .from(tournamentTeamRosters)
        .innerJoin(
          tournamentTeams,
          eq(tournamentTeams.id, tournamentTeamRosters.teamId),
        )
        .where(
          and(
            eq(tournamentTeamRosters.teamId, id),
            eq(tournamentTeams.tournamentId, tournamentId),
          ),
        );
      return row.total;
    },
    context,
  );
  const pageCount = Math.max(1, Math.ceil(total / 10));
  const page = Math.min(parsePageNumber(requested), pageCount);
  return cachedQuery(
    {
      query: "tournament-team-v2",
      role: actor.role,
      args: [tournamentId, id, rosterId ?? null, page],
      policy: "detail",
      admit: page <= 20,
    },
    async () => {
      const [team] = await db
        .select()
        .from(tournamentTeams)
        .where(
          and(
            eq(tournamentTeams.id, id),
            eq(tournamentTeams.tournamentId, tournamentId),
          ),
        );
      if (!team) return null;
      const [roster] = await db
        .select()
        .from(tournamentTeamRosters)
        .where(
          and(
            eq(tournamentTeamRosters.id, rosterId ?? team.currentRosterId),
            eq(tournamentTeamRosters.teamId, id),
          ),
        );
      if (!roster) return null;
      const versions = await db
        .select({
          id: tournamentTeamRosters.id,
          version: tournamentTeamRosters.version,
        })
        .from(tournamentTeamRosters)
        .where(eq(tournamentTeamRosters.teamId, id))
        .orderBy(desc(tournamentTeamRosters.version))
        .limit(10)
        .offset((page - 1) * 10);
      return {
        id,
        tournamentId,
        name: team.name,
        revision: team.revision,
        currentRosterId: team.currentRosterId,
        archivedAt: team.archivedAt?.toISOString() ?? null,
        rosterId: roster.id,
        version: roster.version,
        captainPosition: roster.captainPosition,
        players: await rosterPlayers([roster.id], canManage(actor.role)),
        versions,
        page,
        pageCount,
      };
    },
    context,
  );
}

/** Upload choices contain public roster identity only, never private comments. */
export async function getTournamentReplayOptions(
  tournamentId: string,
  referencedTeamIds: string[] = [],
) {
  await assertSession();
  if (!isUuid(tournamentId)) return [];
  const teams = await db
    .select({
      id: tournamentTeams.id,
      name: tournamentTeams.name,
      currentRosterId: tournamentTeams.currentRosterId,
      archived: sql<boolean>`${tournamentTeams.archivedAt} is not null`,
    })
    .from(tournamentTeams)
    .where(
      and(
        eq(tournamentTeams.tournamentId, tournamentId),
        or(
          isNull(tournamentTeams.archivedAt),
          referencedTeamIds.length
            ? inArray(tournamentTeams.id, referencedTeamIds.filter(isUuid))
            : undefined,
        ),
      ),
    )
    .orderBy(tournamentTeams.name, tournamentTeams.id);
  if (!teams.length) return [];
  const rosters = await db
    .select({
      id: tournamentTeamRosters.id,
      teamId: tournamentTeamRosters.teamId,
      version: tournamentTeamRosters.version,
    })
    .from(tournamentTeamRosters)
    .where(
      inArray(
        tournamentTeamRosters.teamId,
        teams.map((t) => t.id),
      ),
    )
    .orderBy(desc(tournamentTeamRosters.version));
  return teams.map((t) => ({
    ...t,
    rosters: rosters
      .filter((r) => r.teamId === t.id)
      .map((r) => ({ id: r.id, version: r.version })),
  }));
}
