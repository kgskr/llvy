import { and, eq } from "drizzle-orm";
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
  client,
  db,
  migrateTestDatabase,
  resetTestDatabase,
} from "@/test/database";
import {
  auditLogs,
  pendingUploads,
  replayStoragePolicy,
  requestBudgets,
  riotAccounts,
  tournamentGames,
  tournamentGameParticipants,
} from "@/db/schema";
const state = vi.hoisted(() => ({ token: undefined as string | undefined }));
vi.mock("server-only", () => ({}));
vi.mock("@/db", async () => ({ db: (await import("@/test/database")).db }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: state.token }) }),
}));
vi.mock("@vercel/blob", () => ({ del: vi.fn(), list: vi.fn() }));
import { del, list } from "@vercel/blob";
import { createTestSession } from "@/test/auth";
import {
  tournamentFixture,
  submitTournamentFixture,
  linkTournamentFixture,
} from "@/test/tournaments";
import { replayBytes } from "@/test/replay";
import {
  createPendingUpload,
  getPendingUpload,
  claimPendingUpload,
  releasePausedUpload,
} from "./pending-upload-store";
import { processWebReplay } from "./process-web-replay";
import { reconcileExpiredUploads } from "./expired-upload-cleanup";
import { mutateTournamentGame } from "./tournament-games";
import { getTournamentReplayOptions } from "./tournaments";
import { setTournamentTeamArchived } from "./tournament-mutations";
import { ReplaySubmissionUnavailable } from "./replay-policy";
import { POST as reserveTournament } from "@/app/api/tournaments/[id]/uploads/route";
import type { CreatedPendingUpload } from "./pending-upload-store";
let owner: Awaited<ReturnType<typeof createTestSession>>;
const origin = "https://test.private.blob.vercel-storage.com";
function request(binding: CreatedPendingUpload) {
  return new Request("http://localhost/api/process", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...binding,
      blobUrl: `${origin}/${binding.pathname}`,
    }),
  });
}
beforeAll(migrateTestDatabase, 30_000);
beforeEach(async () => {
  await resetTestDatabase();
  owner = await createTestSession("owner");
  state.token = owner.token;
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "vercel_blob_rw_test_secret");
  vi.stubEnv("BLOB_ACCESS", "private");
  vi.mocked(del).mockReset();
  vi.mocked(list).mockReset();
  vi.mocked(list).mockResolvedValue({ blobs: [], hasMore: false });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
afterAll(() => client.close());

describe("tournament review corrections", () => {
  it.each(["40P01", "40001"])(
    "bounds confirmation retries for guaranteed rollback %s",
    async (code) => {
      const f = await tournamentFixture();
      const submitted = await submitTournamentFixture(owner, f.context);
      const transaction = vi
        .spyOn(db, "transaction")
        .mockRejectedValue(Object.assign(new Error("rolled back"), { code }));
      await expect(
        mutateTournamentGame(f.tournamentId, submitted.gameId, 1, "confirm"),
      ).rejects.toThrow("rolled back");
      expect(transaction).toHaveBeenCalledTimes(3);
      expect((await db.select().from(tournamentGames))[0]).toMatchObject({
        reviewState: "pending_review",
        revision: 1,
      });
    },
  );

  it.each(["40P01", "40001"])(
    "commits one complete confirmation after retrying a rolled-back %s attempt",
    async (code) => {
      const f = await tournamentFixture();
      const submitted = await submitTournamentFixture(owner, f.context);
      await linkTournamentFixture(f.players);
      const transaction = db.transaction.bind(db);
      const spy = vi
        .spyOn(db, "transaction")
        .mockImplementation(transaction)
        .mockRejectedValueOnce(
          Object.assign(new Error("rolled back before retry"), { code }),
        );
      await mutateTournamentGame(
        f.tournamentId,
        submitted.gameId,
        1,
        "confirm",
      );
      expect(spy).toHaveBeenCalledTimes(2);
      expect((await db.select().from(tournamentGames))[0]).toMatchObject({
        id: submitted.gameId,
        reviewState: "confirmed",
        revision: 2,
      });
      const participants = await db
        .select()
        .from(tournamentGameParticipants)
        .where(eq(tournamentGameParticipants.gameId, submitted.gameId));
      expect(participants).toHaveLength(10);
      expect(
        participants.every(
          (p) => p.rosterMemberId && p.memberIdSnapshot && p.memberNameSnapshot,
        ),
      ).toBe(true);
      expect(
        await db
          .select()
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.action, "tournament.game_confirm"),
              eq(auditLogs.targetId, submitted.gameId),
            ),
          ),
      ).toHaveLength(1);
    },
  );

  it("does not replay a committed confirmation when a transport error wraps a retryable SQL error", async () => {
    const f = await tournamentFixture();
    const submitted = await submitTournamentFixture(owner, f.context);
    await linkTournamentFixture(f.players);
    const transaction = db.transaction.bind(db);
    const spy = vi
      .spyOn(db, "transaction")
      .mockImplementation(async (...args) => {
        await transaction(...args);
        throw Object.assign(new Error("lost confirmation COMMIT"), {
          code: "ECONNRESET",
          cause: { code: "40P01" },
        });
      });
    await expect(
      mutateTournamentGame(f.tournamentId, submitted.gameId, 1, "confirm"),
    ).rejects.toThrow("lost confirmation COMMIT");
    expect(spy).toHaveBeenCalledTimes(1);
    expect((await db.select().from(tournamentGames))[0]).toMatchObject({
      reviewState: "confirmed",
      revision: 2,
    });
    expect(
      await db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.action, "tournament.game_confirm")),
    ).toHaveLength(1);
  });

  it("does not debit budgets for invalid context, disabled submission or audit rollback", async () => {
    const f = await tournamentFixture();
    await expect(
      createPendingUpload(owner.token, owner, "test.rofl", {
        ...f.context,
        playedAt: "2026-09-01",
      }),
    ).rejects.toThrow();
    await db.update(replayStoragePolicy).set({ tournamentEnabled: false });
    const response = await reserveTournament(
      new Request("http://localhost", {
        method: "POST",
        body: JSON.stringify({ filename: "test.rofl", context: f.context }),
      }),
      { params: Promise.resolve({ id: f.tournamentId }) },
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toHaveProperty(
      "code",
      "replay_submission_unavailable",
    );
    await db.update(replayStoragePolicy).set({ paused: true });
    await expect(
      createPendingUpload(owner.token, owner),
    ).rejects.toBeInstanceOf(ReplaySubmissionUnavailable);
    expect(await db.select().from(requestBudgets)).toHaveLength(0);
    expect(await db.select().from(pendingUploads)).toHaveLength(0);
    await db
      .update(replayStoragePolicy)
      .set({ paused: false, tournamentEnabled: true });
    await client.exec(
      "CREATE FUNCTION reject_review_reservation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='replay.reserved' THEN RAISE EXCEPTION 'test audit rollback'; END IF; RETURN NEW; END $$; CREATE TRIGGER reject_review_reservation BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_review_reservation()",
    );
    try {
      await expect(
        createPendingUpload(owner.token, owner, "test.rofl", f.context),
      ).rejects.toThrow();
    } finally {
      await client.exec(
        "DROP TRIGGER reject_review_reservation ON audit_logs; DROP FUNCTION reject_review_reservation()",
      );
    }
    expect(await db.select().from(requestBudgets)).toHaveLength(0);
    expect(await db.select().from(pendingUploads)).toHaveLength(0);
  });
  it.each([false, true])(
    "returns 503 before a paused claim and resumes the existing binding (tournament=%s)",
    async (tournament) => {
      const f = await tournamentFixture();
      const b = await createPendingUpload(
        owner.token,
        owner,
        "test.rofl",
        tournament ? f.context : undefined,
      );
      const fetcher = vi.fn(async () => new Response(replayBytes().slice()));
      vi.stubGlobal("fetch", fetcher);
      await db.update(replayStoragePolicy).set({ paused: true });
      const response = await processWebReplay(
        request(b),
        tournament ? f.tournamentId : undefined,
      );
      expect(response.status).toBe(503);
      expect(response.headers.get("retry-after")).toBe("30");
      expect(fetcher).not.toHaveBeenCalled();
      expect(del).not.toHaveBeenCalled();
      expect(await getPendingUpload(b.uploadId)).toMatchObject({
        state: "pending",
        blobUrl: null,
      });
      await db.update(replayStoragePolicy).set({ paused: false });
      expect(
        (
          await processWebReplay(
            request(b),
            tournament ? f.tournamentId : undefined,
          )
        ).status,
      ).toBe(200);
    },
  );
  it.each(["inhouse-pause", "tournament-pause", "tournament-disable"])(
    "releases only a rolled-back policy rejection after Blob download (%s)",
    async (mode) => {
      const f = await tournamentFixture();
      const tournament = mode !== "inhouse-pause";
      const b = await createPendingUpload(
        owner.token,
        owner,
        "test.rofl",
        tournament ? f.context : undefined,
      );
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          await db
            .update(replayStoragePolicy)
            .set(
              mode.endsWith("disable")
                ? { tournamentEnabled: false }
                : { paused: true },
            );
          return new Response(replayBytes().slice());
        }),
      );
      expect(
        (
          await processWebReplay(
            request(b),
            tournament ? f.tournamentId : undefined,
          )
        ).status,
      ).toBe(503);
      expect(del).not.toHaveBeenCalled();
      expect(await getPendingUpload(b.uploadId)).toMatchObject({
        state: "pending",
        blobUrl: null,
      });
      expect(
        await db
          .select()
          .from(auditLogs)
          .where(eq(auditLogs.action, "replay.processed")),
      ).toHaveLength(0);
      await db
        .update(replayStoragePolicy)
        .set({ paused: false, tournamentEnabled: true });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(replayBytes().slice())),
      );
      expect(
        (
          await processWebReplay(
            request(b),
            tournament ? f.tournamentId : undefined,
          )
        ).status,
      ).toBe(200);
    },
  );
  it("checks actor, nonce, URL and claim state before releasing a paused upload", async () => {
    const f = await tournamentFixture();
    const b = await createPendingUpload(
      owner.token,
      owner,
      "test.rofl",
      f.context,
    );
    const url = `${origin}/${b.pathname}`;
    await claimPendingUpload(b.uploadId, url);
    const other = await createTestSession("uploader");
    expect(await releasePausedUpload(b.uploadId, "wrong", url, owner)).toBe(
      false,
    );
    expect(
      await releasePausedUpload(b.uploadId, b.nonce, `${url}?wrong`, owner),
    ).toBe(false);
    expect(await releasePausedUpload(b.uploadId, b.nonce, url, other)).toBe(
      false,
    );
    expect(await getPendingUpload(b.uploadId)).toHaveProperty(
      "state",
      "processing",
    );
    expect(await releasePausedUpload(b.uploadId, b.nonce, url, owner)).toBe(
      true,
    );
    expect(await releasePausedUpload(b.uploadId, b.nonce, url, owner)).toBe(
      false,
    );
  });
  it.each(["expired", "failed"])(
    "preserves the tournament audit after %s reservation removal and reports paused cleanup",
    async (outcome) => {
      const f = await tournamentFixture();
      const b = await createPendingUpload(
        owner.token,
        owner,
        "test.rofl",
        f.context,
      );
      if (outcome === "failed") {
        vi.stubGlobal(
          "fetch",
          vi.fn(async () => new Response("not a replay")),
        );
        expect(
          (await processWebReplay(request(b), f.tournamentId)).status,
        ).toBe(422);
      }
      await db
        .update(pendingUploads)
        .set({ expiresAt: new Date(Date.now() - 2 * 86_400_000) })
        .where(eq(pendingUploads.id, b.uploadId));
      await db.update(replayStoragePolicy).set({ paused: true });
      vi.mocked(del).mockClear();
      expect(await reconcileExpiredUploads()).toMatchObject({
        paused: true,
        removed: 0,
        failed: 0,
      });
      expect(del).not.toHaveBeenCalled();
      expect(list).not.toHaveBeenCalled();
      await db.update(replayStoragePolicy).set({ paused: false });
      expect(await reconcileExpiredUploads()).toMatchObject({
        removed: 1,
        failed: 0,
      });
      expect(await getPendingUpload(b.uploadId)).toBeNull();
      const logs = await db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.requestId, b.uploadId));
      expect(logs).toHaveLength(2);
      for (const log of logs)
        expect(log.after).toMatchObject({
          gameDomain: "tournament",
          tournamentId: f.tournamentId,
        });
    },
  );
  it("preserves ingestion identity while clearing and recomputing confirmation attribution", async () => {
    const f = await tournamentFixture();
    await db.insert(riotAccounts).values(
      f.players.map((p, i) => ({
        puuid: `puuid-${i + 1}`,
        gameName: `Player${i + 1}`,
        tagLine: "KR1",
        memberId: p.id,
      })),
    );
    const g = await submitTournamentFixture(owner, f.context);
    const read = () =>
      db
        .select()
        .from(tournamentGameParticipants)
        .where(eq(tournamentGameParticipants.gameId, g.gameId))
        .orderBy(tournamentGameParticipants.id);
    const original = await read();
    expect(original.every((p) => p.ingestedIdentity?.memberId)).toBe(true);
    await mutateTournamentGame(f.tournamentId, g.gameId, 1, "confirm");
    expect((await read()).every((p) => p.rosterMemberId)).toBe(true);
    await mutateTournamentGame(
      f.tournamentId,
      g.gameId,
      2,
      "reopen",
      undefined,
      "Recheck",
    );
    expect(
      (await read()).every(
        (p) =>
          !p.rosterMemberId && !p.memberIdSnapshot && !p.memberNameSnapshot,
      ),
    ).toBe(true);
    await mutateTournamentGame(f.tournamentId, g.gameId, 3, "confirm");
    expect((await read()).every((p) => p.rosterMemberId)).toBe(true);
    await mutateTournamentGame(
      f.tournamentId,
      g.gameId,
      4,
      "correct",
      { ...f.context, kind: "scrim", red: { kind: "scrim_opponent" } },
      "Practice",
    );
    const corrected = await read();
    expect(
      corrected.every(
        (p) =>
          !p.rosterMemberId && !p.memberIdSnapshot && !p.memberNameSnapshot,
      ),
    ).toBe(true);
    expect(corrected.map((p) => p.ingestedIdentity)).toEqual(
      original.map((p) => p.ingestedIdentity),
    );
    expect(corrected.map((p) => p.rawStats)).toEqual(
      original.map((p) => p.rawStats),
    );
    await expect(
      db
        .update(tournamentGameParticipants)
        .set({ ingestedIdentity: null })
        .where(eq(tournamentGameParticipants.gameId, g.gameId)),
    ).rejects.toThrow();
  });
  it("keeps an originally unlinked official identity when converting after later account linking", async () => {
    const f = await tournamentFixture();
    const g = await submitTournamentFixture(owner, f.context);
    await linkTournamentFixture(f.players);
    await mutateTournamentGame(
      f.tournamentId,
      g.gameId,
      1,
      "correct",
      { ...f.context, kind: "scrim" },
      "Practice",
    );
    const players = await db.select().from(tournamentGameParticipants);
    for (const p of players)
      expect(p.ingestedIdentity).toEqual({ memberId: null, memberName: null });
  });
  it("includes a referenced archived team for correction, but rejects writes until restoration", async () => {
    const f = await tournamentFixture();
    const g = await submitTournamentFixture(owner, f.context);
    await setTournamentTeamArchived(f.tournamentId, f.teams[0].id, true);
    expect(
      (await getTournamentReplayOptions(f.tournamentId)).map((t) => t.id),
    ).not.toContain(f.teams[0].id);
    const options = await getTournamentReplayOptions(f.tournamentId, [
      f.teams[0].id,
    ]);
    expect(options.find((t) => t.id === f.teams[0].id)).toMatchObject({
      archived: true,
      rosters: expect.arrayContaining([
        { id: f.context.blue.rosterId, version: 1 },
      ]),
    });
    await expect(
      mutateTournamentGame(
        f.tournamentId,
        g.gameId,
        1,
        "correct",
        f.context,
        "Review",
      ),
    ).rejects.toThrow();
    expect(
      await db
        .select()
        .from(tournamentGames)
        .where(
          and(
            eq(tournamentGames.id, g.gameId),
            eq(tournamentGames.revision, 1),
          ),
        ),
    ).toHaveLength(1);
  });
});
