import { eq } from "drizzle-orm";
import {
  afterAll,
  beforeAll,
  beforeEach,
  afterEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  client,
  db,
  migrateTestDatabase,
  resetTestDatabase,
} from "@/test/database";
import {
  games,
  pendingUploads,
  replayRegistry,
  replayStoragePolicy,
  riotAccounts,
  tournamentGames,
  tournamentGameParticipants,
  tournamentTeams,
} from "@/db/schema";
const state = vi.hoisted(() => ({ token: undefined as string | undefined }));
vi.mock("server-only", () => ({}));
vi.mock("@/db", async () => ({ db: (await import("@/test/database")).db }));
vi.mock("@vercel/blob", () => ({ del: vi.fn(), list: vi.fn() }));
import { del, list } from "@vercel/blob";
import { reconcileExpiredUploads } from "./expired-upload-cleanup";
import { createPendingUpload } from "./pending-upload-store";
import { processWebReplay } from "./process-web-replay";
import { GET as uploadResultRoute } from "@/app/api/tournaments/[id]/uploads/[uploadId]/route";
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: state.token }) }),
}));
import { createTestSession } from "@/test/auth";
import {
  tournamentFixture,
  submitTournamentFixture,
  linkTournamentFixture,
  tournamentReservation,
} from "@/test/tournaments";
import { replayBytes, tenReplayPlayers } from "@/test/replay";
import {
  getTournamentGame,
  getTournamentGames,
  mutateTournamentGame,
  tournamentTeamStats,
  tournamentUploadResult,
} from "./tournament-games";
import { tournamentReplayContext } from "./tournament-replay-input";
import { saveTournament, saveTournamentTeam } from "./tournament-mutations";
import { ingestTournamentReplay } from "./tournament-ingest";
import { ingestReplay } from "./ingest";
import { deleteMember, linkAccount, unlinkAccount } from "./member-mutations";
import { listUnlinkedAccounts, countUnlinkedAccounts } from "./members";
import { listAuditLogs } from "./audit";
import { replayOwnerByBlob } from "./replay-ownership";
let owner: Awaited<ReturnType<typeof createTestSession>>;
beforeAll(migrateTestDatabase, 30_000);
beforeEach(async () => {
  await resetTestDatabase();
  owner = await createTestSession("owner");
  state.token = owner.token;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
afterAll(() => client.close());
describe("separate tournament replay storage", () => {
  it("resolves overlapping mixed-case account identities in the same binary order across replay domains", async () => {
    const f = await tournamentFixture();
    const puuids = ["Zed", "alice", "bravo", "Bravo", "x-2", "x_1", "xA", "xa"];
    const players = tenReplayPlayers().map((p, i) => ({
      ...p,
      PUUID: puuids[i] ?? "",
      RIOT_ID_GAME_NAME:
        i === 8 ? "ZLegacy" : i === 9 ? "aLegacy" : `Player${i}`,
    }));
    await db.insert(riotAccounts).values(
      players.map((p) => ({
        puuid: p.PUUID || null,
        gameName: p.RIOT_ID_GAME_NAME,
        tagLine: "KR1",
      })),
    );
    // Existing accounts are locked immediately before each upsert. Record the
    // real update sequence without replacing either ingestion path or helper.
    await client.exec(`
      CREATE TABLE test_replay_account_order (ordinal bigserial PRIMARY KEY, identity text NOT NULL);
      CREATE FUNCTION test_record_replay_account_order() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        INSERT INTO test_replay_account_order(identity) VALUES (coalesce(NEW.puuid, NEW.game_name || '#' || NEW.tag_line));
        RETURN NEW;
      END;
      $$;
      CREATE TRIGGER test_record_replay_account_order AFTER UPDATE ON riot_accounts
        FOR EACH ROW EXECUTE FUNCTION test_record_replay_account_order();
    `);
    const expected = [
      "Bravo",
      "Zed",
      "alice",
      "bravo",
      "x-2",
      "xA",
      "x_1",
      "xa",
      "ZLegacy#KR1",
      "aLegacy#KR1",
    ];
    const accountOrder = async () =>
      (
        await client.query<{ identity: string }>(
          "SELECT identity FROM test_replay_account_order ORDER BY ordinal",
        )
      ).rows.map((row) => row.identity);
    try {
      await ingestReplay({
        bytes: replayBytes({ players }),
        blobUrl: "https://example.invalid/inhouse-order.rofl",
        originalFilename: "inhouse-order.rofl",
        lastModified: null,
        actor: owner,
      });
      expect(await accountOrder()).toEqual(expected);
      await client.exec("TRUNCATE test_replay_account_order");
      await submitTournamentFixture(
        owner,
        f.context,
        replayBytes({
          players: [...players].reverse(),
          metadata: { gameLength: 1834568 },
        }),
      );
      expect(await accountOrder()).toEqual(expected);
      expect(await db.select().from(riotAccounts)).toHaveLength(10);
      expect(await db.select().from(games)).toHaveLength(1);
      expect(await db.select().from(tournamentGames)).toHaveLength(1);
    } finally {
      await client.exec(`
        DROP TRIGGER test_record_replay_account_order ON riot_accounts;
        DROP FUNCTION test_record_replay_account_order();
        DROP TABLE test_replay_account_order;
      `);
    }
  });
  it("keeps official records private until validated, then freezes attribution across account and member changes", async () => {
    const f = await tournamentFixture();
    const uploader = await createTestSession("uploader");
    const g = await submitTournamentFixture(uploader, f.context);
    expect(
      (await getTournamentGame(f.tournamentId, g.gameId))?.reviewReasons,
    ).not.toHaveLength(0);
    await expect(
      mutateTournamentGame(f.tournamentId, g.gameId, 1, "confirm"),
    ).rejects.toThrow("미연결");
    const viewer = await createTestSession("viewer");
    state.token = viewer.token;
    expect(await getTournamentGame(f.tournamentId, g.gameId)).toBeNull();
    state.token = uploader.token;
    expect(
      (await getTournamentGames(f.tournamentId, "official", "pending")).total,
    ).toBe(1);
    await expect(
      mutateTournamentGame(f.tournamentId, g.gameId, 1, "confirm"),
    ).rejects.toThrow();
    state.token = owner.token;
    await linkTournamentFixture(f.players);
    await mutateTournamentGame(f.tournamentId, g.gameId, 1, "confirm");
    const [account] = await db
      .select()
      .from(riotAccounts)
      .where(eq(riotAccounts.puuid, "puuid-1"));
    await unlinkAccount(account.id);
    await deleteMember(f.players[0].id);
    state.token = viewer.token;
    const detail = await getTournamentGame(f.tournamentId, g.gameId);
    expect(detail?.reviewState).toBe("confirmed");
    expect(detail?.participants.some((p) => p.displayName === "선수 1")).toBe(
      true,
    );
    expect(await db.select().from(games)).toHaveLength(0);
    expect(
      (await tournamentTeamStats(f.tournamentId, "official")).map(
        (t) => t.games,
      ),
    ).toEqual([1, 1]);
    expect(
      (await tournamentTeamStats(f.tournamentId, "scrim")).map((t) => t.games),
    ).toEqual([0, 0]);
  });
  it("persists submitter privacy after reservation removal and never leaks another uploader's pending or excluded duplicate", async () => {
    const f = await tournamentFixture();
    const one = await createTestSession("uploader"),
      two = await createTestSession("uploader");
    const g = await submitTournamentFixture(one, f.context);
    const duplicate = await submitTournamentFixture(two, f.context);
    expect(duplicate.duplicate).toBe(true);
    expect(
      await tournamentUploadResult(two, duplicate, duplicate.uploadId),
    ).toEqual({ uploadId: duplicate.uploadId, duplicate: true });
    expect(await tournamentUploadResult(one, g, g.uploadId)).toHaveProperty(
      "gameId",
      g.gameId,
    );
    await db.delete(pendingUploads);
    state.token = two.token;
    expect(await getTournamentGame(f.tournamentId, g.gameId)).toBeNull();
    expect(
      (await getTournamentGames(f.tournamentId, "official", "pending")).total,
    ).toBe(0);
    state.token = owner.token;
    await mutateTournamentGame(f.tournamentId, g.gameId, 1, "exclude");
    expect(await tournamentUploadResult(one, g, g.uploadId)).not.toHaveProperty(
      "gameId",
    );
    expect(await replayOwnerByBlob(g.blobUrl)).toMatchObject({
      id: g.gameId,
      domain: "tournament",
    });
    expect(await db.select().from(replayRegistry)).toHaveLength(1);
  });
  it("accepts unknown scrim opponents immediately and updates live account names without polluting inhouse statistics", async () => {
    const f = await tournamentFixture();
    const context = tournamentReplayContext({
      ...f.context,
      kind: "scrim",
      playedAt: "2026-09-01",
      red: { kind: "scrim_opponent" },
    });
    const g = await submitTournamentFixture(owner, context);
    expect(
      (await getTournamentGame(f.tournamentId, g.gameId))?.reviewState,
    ).toBe("confirmed");
    expect(await db.select().from(tournamentTeams)).toHaveLength(2);
    const unlinked = await listUnlinkedAccounts();
    expect(unlinked).toHaveLength(10);
    expect(unlinked[0]).toMatchObject({
      gameCount: 1,
      inhouseCount: 0,
      officialCount: 0,
      scrimCount: 1,
    });
    expect(await countUnlinkedAccounts()).toBe(10);
    const [account] = await db
      .select()
      .from(riotAccounts)
      .where(eq(riotAccounts.puuid, "puuid-1"));
    await linkAccount(account.id, f.players[0].id);
    expect(
      (await getTournamentGame(f.tournamentId, g.gameId))?.participants.some(
        (p) => p.displayName === "선수 1",
      ),
    ).toBe(true);
    await mutateTournamentGame(f.tournamentId, g.gameId, 1, "exclude");
    expect(await countUnlinkedAccounts()).toBe(0);
  });
  it("rejects ambiguous context, wrong rosters and cross-domain hashes without inserting accounts or participants", async () => {
    const f = await tournamentFixture();
    for (const value of [
      { ...f.context, red: f.context.blue },
      { ...f.context, red: { kind: "scrim_opponent" } },
      {
        ...f.context,
        kind: "scrim",
        blue: { kind: "scrim_opponent" },
        red: { kind: "scrim_opponent" },
      },
    ])
      expect(() => tournamentReplayContext(value)).toThrow();
    await expect(
      tournamentReservation(owner, {
        ...f.context,
        red: {
          kind: "registered",
          teamId: f.teams[1].id,
          rosterId: f.teams[0].currentRosterId,
        },
      }),
    ).rejects.toThrow("명단 버전");
    const bytes = replayBytes();
    const g = await submitTournamentFixture(owner, f.context, bytes);
    await expect(
      ingestReplay({
        bytes,
        blobUrl: "https://example.invalid/collision.rofl",
        originalFilename: "collision.rofl",
        lastModified: null,
      }),
    ).rejects.toThrow("다른");
    await expect(
      submitTournamentFixture(owner, { ...f.context, kind: "scrim" }, bytes),
    ).rejects.toThrow("다른");
    expect(await db.select().from(riotAccounts)).toHaveLength(10);
    expect(await db.select().from(tournamentGameParticipants)).toHaveLength(10);
    expect(await db.select().from(replayRegistry)).toHaveLength(1);
    expect((await db.select().from(tournamentGames))[0].id).toBe(g.gameId);
    // The same database invariant also protects old/raw inhouse writers.
    await expect(
      db.insert(games).values({
        fileHash: (await db.select().from(replayRegistry))[0].fileHash,
        blobUrl: "https://example.invalid/raw.rofl",
        playedAt: "2026-10-15",
        playedAtSource: "uploaded_at",
      }),
    ).rejects.toThrow();
  });
  it("rechecks the current period on restore, requires reason for review, and stores typed audit before/after links", async () => {
    const f = await tournamentFixture();
    const g = await submitTournamentFixture(owner, f.context);
    await linkTournamentFixture(f.players);
    await mutateTournamentGame(f.tournamentId, g.gameId, 1, "confirm");
    const narrower = {
      name: "기간 변경",
      startsOn: "2026-10-20",
      endsOn: null,
      status: "completed",
    };
    await expect(saveTournament(f.tournamentId, narrower)).rejects.toThrow(
      "확정",
    );
    await mutateTournamentGame(f.tournamentId, g.gameId, 2, "exclude");
    await saveTournament(f.tournamentId, narrower);
    await expect(
      mutateTournamentGame(f.tournamentId, g.gameId, 3, "restore"),
    ).rejects.toThrow("기간 밖");
    await expect(
      mutateTournamentGame(f.tournamentId, g.gameId, 3, "reopen"),
    ).rejects.toThrow();
    await mutateTournamentGame(
      f.tournamentId,
      g.gameId,
      3,
      "correct",
      { ...f.context, playedAt: "2026-10-21" },
      "날짜 정정",
    );
    await mutateTournamentGame(f.tournamentId, g.gameId, 4, "restore");
    await mutateTournamentGame(f.tournamentId, g.gameId, 5, "confirm");
    const audit = (await listAuditLogs()).find(
      (row) => row.action === "tournament.game_correct",
    )!;
    expect(audit.before).toMatchObject({
      playedAtOverride: "2026-10-15",
      blueRosterId: f.context.blue.rosterId,
    });
    expect(audit.after).toMatchObject({
      playedAtOverride: "2026-10-21",
      gameDomain: "tournament",
      tournamentId: f.tournamentId,
      reason: "날짜 정정",
    });
    expect(audit.gamePath).toBe(
      `/tournaments/${f.tournamentId}/games/${g.gameId}`,
    );
  });
  it("preserves historical roster selection and rejects the same member playing on both sides", async () => {
    const f = await tournamentFixture();
    await saveTournamentTeam(f.tournamentId, f.teams[0].id, 1, {
      name: "새 명단",
      captainPosition: "JUNGLE",
      players: f.players.slice(0, 5).map((p, i) => ({
        position: ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"][i],
        memberId: p.id,
        comment: "",
      })),
    });
    const g = await submitTournamentFixture(
      owner,
      f.context,
      replayBytes({
        players: tenReplayPlayers().map((p) => ({
          ...p,
          TEAM_POSITION: "MIDDLE",
        })),
      }),
    );
    await linkTournamentFixture(f.players);
    await db
      .update(riotAccounts)
      .set({ memberId: f.players[0].id })
      .where(eq(riotAccounts.puuid, "puuid-6"));
    await expect(
      mutateTournamentGame(f.tournamentId, g.gameId, 1, "confirm"),
    ).rejects.toThrow();
    await linkTournamentFixture(f.players);
    await mutateTournamentGame(f.tournamentId, g.gameId, 1, "confirm");
    expect(
      (await getTournamentGame(f.tournamentId, g.gameId))?.blueRosterId,
    ).toBe(f.context.blue.rosterId);
  });
  it("rolls back ownership and participants when audit fails, and disables new registration without hiding originals", async () => {
    const f = await tournamentFixture();
    const pending = await tournamentReservation(owner, f.context);
    await client.exec(
      "CREATE FUNCTION fail_tournament_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='replay.processed' THEN RAISE EXCEPTION 'audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_tournament_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fail_tournament_audit()",
    );
    try {
      await expect(
        ingestTournamentReplay({
          ...pending,
          actor: owner,
          context: f.context,
          bytes: replayBytes(),
          originalFilename: "fixture.rofl",
          lastModified: null,
        }),
      ).rejects.toThrow();
    } finally {
      await client.exec(
        "DROP TRIGGER fail_tournament_audit ON audit_logs; DROP FUNCTION fail_tournament_audit()",
      );
    }
    expect(await db.select().from(replayRegistry)).toHaveLength(0);
    expect(await db.select().from(riotAccounts)).toHaveLength(0);
    const g = await submitTournamentFixture(owner, f.context);
    await db.update(replayStoragePolicy).set({ tournamentEnabled: false });
    await expect(tournamentReservation(owner, f.context)).rejects.toThrow(
      "준비 중",
    );
    expect(await replayOwnerByBlob(g.blobUrl)).toHaveProperty("id", g.gameId);
    expect(await getTournamentGame(f.tournamentId, g.gameId)).not.toBeNull();
    await expect(db.delete(replayRegistry)).rejects.toThrow();
  });
  it.each(["pending_review", "confirmed", "excluded"])(
    "preserves a %s tournament Blob through expired reservation reconciliation",
    async (status) => {
      const f = await tournamentFixture();
      const g = await submitTournamentFixture(owner, f.context);
      const origin = "https://test.private.blob.vercel-storage.com";
      vi.stubEnv("BLOB_READ_WRITE_TOKEN", "vercel_blob_rw_test_secret");
      vi.stubEnv("BLOB_ACCESS", "private");
      const blobUrl = `${origin}/${g.pathname}`;
      await db
        .update(tournamentGames)
        .set({
          blobUrl,
          reviewState: status === "confirmed" ? "confirmed" : "pending_review",
          excludedAt: status === "excluded" ? new Date() : null,
        })
        .where(eq(tournamentGames.id, g.gameId));
      await db
        .update(pendingUploads)
        .set({ blobUrl, expiresAt: new Date(Date.now() - 2 * 86_400_000) })
        .where(eq(pendingUploads.id, g.uploadId));
      vi.mocked(list).mockResolvedValue({
        blobs: [
          {
            url: blobUrl,
            downloadUrl: blobUrl,
            pathname: g.pathname,
            size: 5,
            uploadedAt: new Date(),
            etag: "fixture",
          },
        ],
        hasMore: false,
      });
      vi.mocked(del).mockClear();
      expect((await reconcileExpiredUploads()).failed).toBe(0);
      expect(del).not.toHaveBeenCalled();
      expect(await replayOwnerByBlob(blobUrl)).toHaveProperty("id", g.gameId);
    },
  );
  it("binds the HTTP destination, persists lost-COMMIT results and recovers them without deleting the original", async () => {
    const f = await tournamentFixture();
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "vercel_blob_rw_test_secret");
    vi.stubEnv("BLOB_ACCESS", "private");
    const pending = await createPendingUpload(
      owner.token,
      owner,
      "fixture.rofl",
      f.context,
    );
    const blobUrl = `https://test.private.blob.vercel-storage.com/${pending.pathname}`;
    const request = () =>
      new Request(
        `http://localhost/api/tournaments/${f.tournamentId}/process`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...pending,
            blobUrl,
            context: { ...f.context, kind: "scrim" },
          }),
        },
      );
    const fetcher = vi.fn(async () => new Response(replayBytes().slice()));
    vi.stubGlobal("fetch", fetcher);
    expect((await processWebReplay(request())).status).toBe(409);
    expect(fetcher).not.toHaveBeenCalled();
    const transaction = db.transaction.bind(db);
    vi.spyOn(db, "transaction").mockImplementation(
      async (...args: Parameters<typeof transaction>) => {
        const result = await transaction(...args);
        if (result && typeof result === "object" && "gameId" in result)
          throw new Error("lost COMMIT reply");
        return result;
      },
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(del).mockClear();
    expect((await processWebReplay(request(), f.tournamentId)).status).toBe(
      500,
    );
    expect(del).not.toHaveBeenCalled();
    const [game] = await db.select().from(tournamentGames);
    expect(game.kind).toBe("official");
    const response = await uploadResultRoute(new Request("http://localhost"), {
      params: Promise.resolve({
        id: f.tournamentId,
        uploadId: pending.uploadId,
      }),
    });
    expect(await response.json()).toMatchObject({
      state: "processed",
      gameId: game.id,
      reviewState: "pending_review",
    });
    expect(await replayOwnerByBlob(blobUrl)).toHaveProperty("id", game.id);
  });
});
