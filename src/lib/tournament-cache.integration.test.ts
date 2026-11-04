import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type Redis from "ioredis";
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
import type { Actor } from "@/lib/auth";
import {
  authAccounts,
  replayStoragePolicy,
  tournaments,
  tournamentTeams,
  tournamentTeamRosters,
  tournamentTeamMembers,
  tournamentGames,
} from "@/db/schema";
import {
  client,
  db,
  migrateTestDatabase,
  resetTestDatabase,
} from "@/test/database";
import { ownerActor } from "@/test/actor";

const fixture = vi.hoisted(() => ({
  role: "owner" as Actor["role"],
  accountId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  revision: "revision-1",
  enabled: true,
  stored: new Map<string, string>(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/db", async () => ({ db: (await import("@/test/database")).db }));
vi.mock("@/lib/redis", () => ({
  getRedisConnection: async () => null,
  redisFailed: vi.fn(),
}));
vi.mock("@/lib/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/session")>()),
  assertSession: async () => ({
    ...ownerActor,
    role: fixture.role,
    accountId: fixture.accountId,
  }),
}));
vi.mock("@/lib/cache-context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/cache-context")>();
  const connection = {
    prefix: "tournament-cache-test",
    client: {
      get: async (key: string) => fixture.stored.get(key) ?? null,
      set: async (key: string, value: string) => {
        fixture.stored.set(key, value);
        return "OK";
      },
    } as unknown as Redis,
  };
  return {
    ...actual,
    prepareCache: async () =>
      fixture.enabled
        ? {
            connection,
            revision: fixture.revision,
            snapshot: { epoch: "fixture", values: {} },
            budget: new actual.CacheBudget(),
            reads: new actual.CacheReads(connection.client),
          }
        : null,
  };
});

import { POSITIONS } from "./tournament-input";
import {
  getTournamentList,
  getTournamentTeam,
  getTournamentTeams,
} from "./tournaments";
import { getTournamentGames } from "./tournament-games";

const tournamentId = randomUUID();
const otherAccountId = randomUUID();
const teamIds = Array.from({ length: 201 }, () => randomUUID());
const rosterIds = Array.from({ length: 201 }, () => randomUUID());
const historyIds = Array.from({ length: 200 }, () => randomUUID());
const gameIds = Array.from({ length: 201 }, () => randomUUID());
const pendingId = randomUUID();
const otherPendingId = randomUUID();

beforeAll(async () => {
  await migrateTestDatabase();
  await resetTestDatabase();
  await db
    .update(replayStoragePolicy)
    .set({ paused: false, tournamentEnabled: true });
  const [account] = await db
    .select()
    .from(authAccounts)
    .where(eq(authAccounts.id, ownerActor.accountId));
  await db.insert(authAccounts).values({
    ...account,
    id: otherAccountId,
    discordUserId: "999999999999999999",
  });
  await db.insert(tournaments).values(
    Array.from({ length: 201 }, (_, i) => ({
      id: i === 0 ? tournamentId : randomUUID(),
      name: `대회 ${i}`,
      startsOn: "2026-10-01",
      status: "ongoing",
    })),
  );
  await db.transaction(async (tx) => {
    await tx.insert(tournamentTeams).values(
      teamIds.map((id, i) => ({
        id,
        tournamentId,
        name: `팀 ${i}`,
        currentRosterId: rosterIds[i],
      })),
    );
    const rosters = [
      ...rosterIds.map((id, i) => ({
        id,
        teamId: teamIds[i],
        version: 1,
        captainPosition: "TOP",
      })),
      ...historyIds.map((id, i) => ({
        id,
        teamId: teamIds[0],
        version: i + 2,
        captainPosition: "TOP",
      })),
    ];
    await tx.insert(tournamentTeamRosters).values(rosters);
    await tx.insert(tournamentTeamMembers).values(
      rosters.flatMap(({ id }) =>
        POSITIONS.map((position) => ({
          rosterId: id,
          position,
          memberIdSnapshot: randomUUID(),
          memberNameSnapshot: `${position} 선수`,
          comment: "관리자 코멘트",
        })),
      ),
    );
  });
  const game = {
    tournamentId,
    kind: "scrim",
    originalPlayedAt: "2026-10-15",
    originalPlayedAtSource: "file_mtime",
    playedAt: "2026-10-15",
    submittedBy: ownerActor.accountId,
    reviewState: "confirmed",
    blueKind: "registered",
    blueTeamId: teamIds[0],
    blueRosterId: rosterIds[0],
    blueName: "블루",
    redKind: "registered",
    redTeamId: teamIds[1],
    redRosterId: rosterIds[1],
    redName: "레드",
  };
  await db.insert(tournamentGames).values([
    ...gameIds.map((id, i) => ({
      ...game,
      id,
      fileHash: String(i).padStart(64, "0"),
      blobUrl: `https://blob.invalid/${id}`,
    })),
    {
      ...game,
      id: pendingId,
      kind: "official",
      reviewState: "pending_review",
      fileHash: "a".repeat(64),
      blobUrl: "https://blob.invalid/pending",
    },
    {
      ...game,
      id: otherPendingId,
      submittedBy: otherAccountId,
      kind: "official",
      reviewState: "pending_review",
      fileHash: "b".repeat(64),
      blobUrl: "https://blob.invalid/other-pending",
    },
    {
      ...game,
      fileHash: "c".repeat(64),
      blobUrl: "https://blob.invalid/excluded",
      excludedAt: new Date(),
    },
  ]);
}, 30_000);
beforeEach(() => {
  fixture.role = "owner";
  fixture.accountId = ownerActor.accountId;
  fixture.revision = "revision-1";
  fixture.enabled = true;
  fixture.stored.clear();
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  vi.unstubAllEnvs();
  await client.close();
});

const readers = [
  {
    name: "tournaments",
    read: (page?: string | string[]) => getTournamentList(page),
  },
  {
    name: "teams",
    read: (page?: string | string[]) => getTournamentTeams(tournamentId, page),
  },
  {
    name: "roster history",
    read: (page?: string | string[]) =>
      getTournamentTeam(tournamentId, teamIds[0], undefined, page),
  },
  {
    name: "games",
    read: (page?: string | string[]) =>
      getTournamentGames(tournamentId, "scrim", "active", page),
  },
];

describe("tournament pagination with real loaders and query cache", () => {
  it.each(readers)(
    "shares equivalent $name page requests and their count",
    async ({ read }) => {
      const selects = vi.spyOn(db, "select");
      const first = await read();
      expect(first).toMatchObject({ page: 1, pageCount: 21 });
      expect(fixture.stored.size).toBe(2);
      selects.mockClear();
      for (const page of ["1", "01", "invalid-a", "invalid-b", ["1"]])
        expect(await read(page)).toEqual(first);
      expect(selects).not.toHaveBeenCalled();
      expect(fixture.stored.size).toBe(2);
    },
  );

  it.each(readers)(
    "caches page 20 but bypasses valid deeper $name pages",
    async ({ read }) => {
      const selects = vi.spyOn(db, "select");
      expect(await read("20")).toMatchObject({ page: 20 });
      expect(fixture.stored.size).toBe(2);
      selects.mockClear();
      await read("020");
      expect(selects).not.toHaveBeenCalled();
      const last = await read("99999");
      expect(last).toMatchObject({ page: 21 });
      expect(selects).toHaveBeenCalled();
      selects.mockClear();
      expect(await read("21")).toEqual(last);
      expect(selects).toHaveBeenCalled();
      expect(fixture.stored.size).toBe(2);
    },
  );

  it("clamps distinct oversized requests to the same admitted page", async () => {
    const selects = vi.spyOn(db, "select");
    const first = await getTournamentGames(
      tournamentId,
      "official",
      "pending",
      "99",
    );
    expect(first).toMatchObject({ page: 1, total: 2 });
    selects.mockClear();
    expect(
      await getTournamentGames(tournamentId, "official", "pending", "999"),
    ).toEqual(first);
    expect(selects).not.toHaveBeenCalled();
    expect(fixture.stored.size).toBe(2);
  });

  it("isolates management comments across roles even when the private cache is warm", async () => {
    const management = await getTournamentTeam(tournamentId, teamIds[0]);
    expect(management?.players[0].comment).toBe("관리자 코멘트");
    fixture.role = "viewer";
    const publicTeam = await getTournamentTeam(
      tournamentId,
      teamIds[0],
      undefined,
      "01",
    );
    expect(publicTeam?.players).toHaveLength(5);
    expect(publicTeam?.players.every((p) => !("comment" in p))).toBe(true);
    const selects = vi.spyOn(db, "select");
    expect(await getTournamentTeam(tournamentId, teamIds[0])).toEqual(
      publicTeam,
    );
    expect(selects).not.toHaveBeenCalled();
  });

  it("separates submitter-private counts and pages and checks current visibility authority", async () => {
    fixture.role = "uploader";
    const first = await getTournamentGames(tournamentId, "official", "pending");
    expect(first.total).toBe(1);
    expect(first.games.map((g) => g.id)).toEqual([pendingId]);
    fixture.accountId = otherAccountId;
    const second = await getTournamentGames(
      tournamentId,
      "official",
      "pending",
      "01",
    );
    expect(second.total).toBe(1);
    expect(second.games.map((g) => g.id)).toEqual([otherPendingId]);
    fixture.role = "owner";
    expect(
      (await getTournamentGames(tournamentId, "official", "pending")).total,
    ).toBe(2);
    expect(
      (await getTournamentGames(tournamentId, "scrim", "active")).total,
    ).toBe(201);
    expect(
      (await getTournamentGames(tournamentId, "scrim", "excluded")).total,
    ).toBe(1);
    fixture.role = "viewer";
    await expect(
      getTournamentGames(tournamentId, "official", "pending"),
    ).rejects.toThrow();
    await expect(
      getTournamentGames(tournamentId, "scrim", "excluded"),
    ).rejects.toThrow();
  });

  it("reloads count and page under a new dependency revision", async () => {
    await getTournamentList();
    const selects = vi.spyOn(db, "select");
    fixture.revision = "revision-2";
    await getTournamentList("01");
    expect(selects).toHaveBeenCalled();
    expect(fixture.stored.size).toBe(4);
    selects.mockClear();
    await getTournamentList();
    expect(selects).not.toHaveBeenCalled();
  });

  it.each(readers)(
    "bypasses both $name caches when policy is disabled",
    async ({ read }) => {
      fixture.enabled = false;
      const first = await read();
      const selects = vi.spyOn(db, "select");
      expect(await read("01")).toEqual(first);
      expect(selects).toHaveBeenCalled();
      expect(fixture.stored.size).toBe(0);
    },
  );
});
