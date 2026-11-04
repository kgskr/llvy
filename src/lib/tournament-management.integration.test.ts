import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  auditLogs,
  members,
  tournamentTeamMembers,
  tournamentTeamRosters,
  tournamentTeams,
  tournaments,
} from "@/db/schema";
import {
  client,
  db,
  migrateTestDatabase,
  resetTestDatabase,
} from "@/test/database";
import { createTestSession } from "@/test/auth";
const mocks = vi.hoisted(() => ({ token: undefined as string | undefined }));
vi.mock("server-only", () => ({}));
vi.mock("@/db", async () => ({ db: (await import("@/test/database")).db }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => (mocks.token ? { value: mocks.token } : undefined),
  }),
}));
import {
  saveTournament,
  saveTournamentTeam,
  setTournamentArchived,
  setTournamentTeamArchived,
} from "./tournament-mutations";
import {
  getTournament,
  getTournamentList,
  getTournamentTeam,
  getTournamentTeams,
} from "./tournaments";
import { deleteMember } from "./member-mutations";
import {
  POSITIONS,
  rosterInput,
  tournamentInput,
  tournamentText,
} from "./tournament-input";

beforeAll(migrateTestDatabase, 30_000);
beforeEach(async () => {
  await resetTestDatabase();
  vi.stubEnv("AUTH_SECRET", "tournament-integration-signing-secret-32-bytes");
  mocks.token = (await createTestSession("owner")).token;
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => client.close());
const base = {
  name: "가을 대회",
  startsOn: "2026-10-01",
  endsOn: null,
  status: "preparing",
};
async function roster() {
  const rows = await db
    .insert(members)
    .values(POSITIONS.map((_, i) => ({ name: `선수 ${i}` })))
    .returning();
  return {
    name: "첫 팀",
    captainPosition: "TOP",
    players: POSITIONS.map((position, i) => ({
      position,
      memberId: rows[i].id,
      comment: "관리 전용",
    })),
  };
}
describe("tournament management", () => {
  it("keeps dates optional and status independent, supports pagination and archival", async () => {
    const id = await saveTournament(null, base);
    await saveTournament(id, { ...base, status: "completed" });
    expect(await getTournament(id)).toMatchObject({
      endsOn: null,
      status: "completed",
    });
    await saveTournament(id, { ...base, endsOn: "2026-10-31" });
    await saveTournament(id, base);
    await expect(
      saveTournament(id, { ...base, endsOn: "2026-09-30" }),
    ).rejects.toThrow();
    await setTournamentArchived(id, true);
    expect((await getTournamentList()).total).toBe(0);
    expect((await getTournamentList(undefined, true)).total).toBe(1);
    await expect(saveTournament(id, base)).rejects.toThrow("보관");
    await setTournamentArchived(id, false);
    for (let i = 0; i < 10; i++)
      await saveTournament(null, { ...base, name: `대회 ${i}` });
    expect((await getTournamentList()).tournaments).toHaveLength(10);
    expect((await getTournamentList("99")).page).toBe(2);
  });
  it("validates names, calendar dates, five distinct players and Unicode comments", async () => {
    expect(() =>
      tournamentInput({ ...base, startsOn: "2026-02-30" }),
    ).toThrow();
    expect(() => tournamentInput({ ...base, name: " \n" })).toThrow();
    expect(tournamentText("한".repeat(100), "코멘트", true)).toHaveLength(100);
    for (const text of ["한".repeat(101), "\0", "\ud800"])
      expect(() => tournamentText(text, "코멘트", true)).toThrow();
    expect(tournamentText("", "코멘트", true)).toBeNull();
    expect(tournamentText(" \n", "코멘트", true)).toBe(" \n");
    const input = await roster();
    for (const size of [4, 6])
      expect(() =>
        rosterInput({
          ...input,
          players: Array.from({ length: size }, (_, i) => input.players[i % 5]),
        }),
      ).toThrow();
    expect(() =>
      rosterInput({ ...input, captainPosition: "OUTSIDE" }),
    ).toThrow();
    expect(() =>
      rosterInput({
        ...input,
        players: input.players.map((p) => ({
          ...p,
          memberId: input.players[0].memberId,
        })),
      }),
    ).toThrow();
  });
  it("rejects supplied invalid roster identifiers while preserving current and historical selection", async () => {
    const id = await saveTournament(null, base);
    const input = await roster();
    const teamId = await saveTournamentTeam(id, null, null, input);
    const original = (await getTournamentTeam(id, teamId))!;
    await saveTournamentTeam(id, teamId, original.revision, {
      ...input,
      captainPosition: "JUNGLE",
    });
    const current = (await getTournamentTeam(id, teamId))!;
    expect(current.version).toBe(2);
    expect(current.rosterId).not.toBe(original.rosterId);
    expect(await getTournamentTeam(id, teamId, current.rosterId)).toEqual(
      current,
    );
    expect(
      await getTournamentTeam(id, teamId, original.rosterId),
    ).toMatchObject({
      rosterId: original.rosterId,
      version: 1,
      captainPosition: "TOP",
    });
    for (const invalid of ["", "not-a-uuid", randomUUID()])
      expect(await getTournamentTeam(id, teamId, invalid)).toBeNull();
    const otherTeam = await saveTournamentTeam(id, null, null, input);
    const otherRoster = (await getTournamentTeam(id, otherTeam))!;
    expect(
      await getTournamentTeam(id, teamId, otherRoster.rosterId),
    ).toBeNull();
  });
  it("allows repeated membership across teams and preserves replacement history and deleted snapshots", async () => {
    const id = await saveTournament(null, { ...base, status: "ongoing" });
    const input = await roster();
    const teamId = await saveTournamentTeam(id, null, null, input);
    await saveTournamentTeam(id, null, null, input);
    const other = await saveTournament(null, base);
    await saveTournamentTeam(other, null, null, input);
    const original = (await getTournamentTeam(id, teamId))!;
    const [replacement] = await db
      .insert(members)
      .values({ name: "교체 선수" })
      .returning();
    const updated = {
      ...input,
      captainPosition: "JUNGLE",
      players: input.players.map((p, i) =>
        i ? p : { ...p, memberId: replacement.id, comment: "" },
      ),
    };
    await saveTournamentTeam(id, teamId, original.revision, updated);
    await expect(
      saveTournamentTeam(id, teamId, original.revision, input),
    ).rejects.toThrow("새로고침");
    const current = (await getTournamentTeam(id, teamId))!;
    expect(current.players[0].comment).toBeNull();
    expect(current.captainPosition).toBe("JUNGLE");
    expect(
      (await getTournamentTeam(id, teamId, original.rosterId))?.players[0]
        .memberId,
    ).toBe(input.players[0].memberId);
    await deleteMember(input.players[0].memberId);
    const historical = (await getTournamentTeam(
      id,
      teamId,
      original.rosterId,
    ))!;
    expect(historical.players).toHaveLength(5);
    expect(historical.players[0]).toMatchObject({
      memberId: null,
      memberName: "선수 0",
    });
    await setTournamentTeamArchived(id, teamId, true);
    await expect(
      saveTournamentTeam(id, teamId, current.revision, updated),
    ).rejects.toThrow("보관");
    expect((await getTournamentTeams(id)).total).toBe(1);
    await setTournamentTeamArchived(id, teamId, false);
    expect((await getTournamentTeams(id)).total).toBe(2);
  });
  it("rejects incomplete direct DB writes and enforces immutable rosters and comment bounds", async () => {
    const id = await saveTournament(null, base);
    const input = await roster();
    const teamId = await saveTournamentTeam(id, null, null, input);
    const team = (await getTournamentTeam(id, teamId))!;
    await expect(
      db
        .update(tournamentTeamMembers)
        .set({ comment: "변조" })
        .where(eq(tournamentTeamMembers.rosterId, team.rosterId)),
    ).rejects.toThrow();
    await expect(
      db.transaction(async (tx) => {
        const next = randomUUID();
        await tx
          .insert(tournamentTeamRosters)
          .values({ id: next, teamId, version: 2, captainPosition: "TOP" });
        await tx
          .update(tournamentTeams)
          .set({ currentRosterId: next })
          .where(eq(tournamentTeams.id, teamId));
      }),
    ).rejects.toThrow();
    await expect(
      saveTournamentTeam(id, null, null, {
        ...input,
        players: input.players.map((p) => ({
          ...p,
          comment: "가".repeat(101),
        })),
      }),
    ).rejects.toThrow();
    const legal = "가".repeat(98) + "😀\n";
    await saveTournamentTeam(id, teamId, 1, {
      ...input,
      players: input.players.map((p) => ({ ...p, comment: legal })),
    });
    expect((await getTournamentTeam(id, teamId))?.players[0].comment).toBe(
      legal,
    );
    await expect(
      db.transaction(async (tx) => {
        const next = randomUUID();
        await tx
          .insert(tournamentTeamRosters)
          .values({ id: next, teamId, version: 3, captainPosition: "TOP" });
        await tx.insert(tournamentTeamMembers).values({
          rosterId: next,
          position: "TOP",
          memberId: input.players[0].memberId,
          memberIdSnapshot: input.players[0].memberId,
          memberNameSnapshot: "검증",
          comment: "가".repeat(101),
        });
      }),
    ).rejects.toThrow();
    expect(await db.select().from(tournamentTeams)).toHaveLength(1);
  });
  it("hides comments for viewer/uploader and rejects their direct mutations", async () => {
    const id = await saveTournament(null, base);
    const team = await saveTournamentTeam(id, null, null, await roster());
    expect((await getTournamentTeam(id, team))?.players[0].comment).toBe(
      "관리 전용",
    );
    for (const role of ["viewer", "uploader"] as const) {
      mocks.token = (await createTestSession(role)).token;
      const result = await getTournamentTeam(id, team);
      expect(result?.players[0]).not.toHaveProperty("comment");
      expect(JSON.stringify(await getTournamentTeams(id))).not.toContain(
        "관리 전용",
      );
      await expect(saveTournament(null, base)).rejects.toThrow();
      await expect(setTournamentArchived(id, true)).rejects.toThrow();
    }
  });
  it("rolls management writes back when audit fails and preserves new audit fields", async () => {
    const id = await saveTournament(null, base);
    const [log] = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.targetId, id));
    expect(log.after).toMatchObject({
      startsOn: base.startsOn,
      endsOn: null,
      status: "preparing",
    });
    await client.exec(`CREATE FUNCTION reject_tournament_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit unavailable'; END; $$;
      CREATE TRIGGER reject_tournament_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_tournament_audit();`);
    try {
      await expect(
        saveTournament(null, { ...base, name: "실패 대회" }),
      ).rejects.toThrow();
      await expect(
        saveTournamentTeam(id, null, null, await roster()),
      ).rejects.toThrow();
      expect(await db.select().from(tournaments)).toHaveLength(1);
      expect(await db.select().from(tournamentTeams)).toHaveLength(0);
    } finally {
      await client.exec(
        "DROP TRIGGER reject_tournament_audit ON audit_logs; DROP FUNCTION reject_tournament_audit();",
      );
    }
  });
});
