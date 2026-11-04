import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { eq } from "drizzle-orm";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { migrate } from "drizzle-orm/node-postgres/migrator";
const state = vi.hoisted(() => ({
  pool: undefined as import("pg").Pool | undefined,
  fallback: undefined as string | undefined,
}));
const tokens = new AsyncLocalStorage<string>();
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => ({ value: tokens.getStore() ?? state.fallback }),
  }),
}));
vi.mock("@/db", async () => {
  const connectionString = process.env.LLVY_TOURNAMENT_POSTGRES_TEST_URL;
  if (!connectionString) return { db: undefined };
  const url = new URL(connectionString);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.hostname !== "127.0.0.1" ||
    url.pathname !== "/llvy_tournament_test" ||
    url.search ||
    url.hash
  )
    throw new Error(
      "Tournament tests require a disposable local llvy_tournament_test database.",
    );
  const { Pool } = await import("pg");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  state.pool = new Pool({
    connectionString,
    max: 8,
    statement_timeout: 10_000,
    lock_timeout: 5_000,
  });
  return { db: drizzle(state.pool, { schema: await import("@/db/schema") }) };
});
vi.mock("@/test/database", async () => ({ db: (await import("@/db")).db }));
import { db } from "@/db";
import { prepareOwnerFixture, createTestSession } from "@/test/auth";
import {
  members,
  adminGrants,
  tournamentTeamRosters,
  riotAccounts,
} from "@/db/schema";
import { postgresErrorCode } from "./postgres-error";
import { saveTournament, saveTournamentTeam } from "./tournament-mutations";
import { getTournamentTeam } from "./tournaments";
import { POSITIONS } from "./tournament-input";
import { deleteMember } from "./member-mutations";
import {
  tournamentFixture,
  submitTournamentFixture,
  linkTournamentFixture,
  tournamentReservation,
} from "@/test/tournaments";
import { mutateTournamentGame } from "./tournament-games";
import { ingestReplay } from "./ingest";
import { ingestTournamentReplay } from "./tournament-ingest";
import {
  createPendingUpload,
  claimPendingUpload,
} from "./pending-upload-store";
import { replayBytes } from "@/test/replay";

describe.skipIf(!process.env.LLVY_TOURNAMENT_POSTGRES_TEST_URL)(
  "PostgreSQL tournament concurrency",
  () => {
    beforeAll(async () => {
      await migrate(db as never, { migrationsFolder: "drizzle" });
    }, 30_000);
    beforeEach(async () => {
      await state.pool!.query(
        "TRUNCATE tournaments, games, riot_accounts, pending_uploads, members, auth_accounts, audit_logs, request_budgets CASCADE",
      );
      await prepareOwnerFixture();
      state.fallback = (await createTestSession("owner")).token;
    });
    afterAll(async () => {
      vi.unstubAllEnvs();
      await state.pool?.end();
    });
    async function fixture() {
      const id = await saveTournament(null, {
        name: "경쟁 대회",
        startsOn: "2026-10-01",
        endsOn: null,
        status: "ongoing",
      });
      const rows = await db
        .insert(members)
        .values(POSITIONS.map((_, i) => ({ name: `출전자 ${i}` })))
        .returning();
      const input = {
        name: "동시 수정 팀",
        captainPosition: "TOP",
        players: POSITIONS.map((position, i) => ({
          position,
          memberId: rows[i].id,
          comment: "",
        })),
      };
      const teamId = await saveTournamentTeam(id, null, null, input);
      return { id, teamId, input };
    }
    it("serializes competing revision writes and retains complete history", async () => {
      const { id, teamId, input } = await fixture();
      const replacements = await db
        .insert(members)
        .values([{ name: "교체 A" }, { name: "교체 B" }])
        .returning();
      const results = await Promise.allSettled(
        replacements.map((member, index) =>
          saveTournamentTeam(id, teamId, 1, {
            ...input,
            name: `승자 후보 ${index}`,
            captainPosition: index ? "JUNGLE" : "BOTTOM",
            players: input.players.map((p, i) =>
              i ? p : { ...p, memberId: member.id },
            ),
          }),
        ),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
      const team = (await getTournamentTeam(id, teamId))!;
      expect(team.revision).toBe(2);
      expect(team.players).toHaveLength(5);
      expect(
        await db
          .select()
          .from(tournamentTeamRosters)
          .where(eq(tournamentTeamRosters.teamId, teamId)),
      ).toHaveLength(2);
    });
    it("keeps five snapshot slots after deletion, permits cross-team membership", async () => {
      const { id, teamId, input } = await fixture();
      await saveTournamentTeam(id, null, null, input);
      await deleteMember(input.players[0].memberId);
      const team = (await getTournamentTeam(id, teamId))!;
      expect(team.players).toHaveLength(5);
      expect(team.players[0].memberId).toBeNull();
      expect(team.players[0].memberName).toBe("출전자 0");
      await expect(saveTournamentTeam(id, teamId, 1, input)).rejects.toThrow(
        "삭제된",
      );
    });
    it("rejects a mutation after a concurrent committed grant revocation", async () => {
      const { id, teamId, input } = await fixture();
      const admin = await createTestSession("admin");
      const blocker = await state.pool!.connect();
      try {
        await blocker.query("BEGIN");
        await blocker.query(
          "SELECT id FROM auth_accounts WHERE id=$1 FOR UPDATE",
          [admin.accountId],
        );
        const attempt = tokens.run(admin.token, () =>
          saveTournamentTeam(id, teamId, 1, input),
        );
        // Attach rejection handler before releasing the authority lock.
        const observed = Promise.allSettled([attempt]);
        await delay(60);
        await blocker.query(
          "UPDATE admin_grants SET revoked_at=now() WHERE id=$1",
          [admin.adminGrantId],
        );
        await blocker.query("COMMIT");
        expect((await observed)[0].status).toBe("rejected");
        expect((await getTournamentTeam(id, teamId))?.revision).toBe(1);
        expect(
          (
            await db
              .select()
              .from(adminGrants)
              .where(eq(adminGrants.id, admin.adminGrantId!))
          )[0].revokedAt,
        ).not.toBeNull();
      } finally {
        await blocker.query("ROLLBACK");
        blocker.release();
      }
    });
    it("serializes restore with period shortening so no active official record escapes the period", async () => {
      const f = await tournamentFixture(),
        owner = await createTestSession("owner");
      const g = await submitTournamentFixture(owner, f.context);
      await linkTournamentFixture(f.players);
      await mutateTournamentGame(f.tournamentId, g.gameId, 1, "confirm");
      await mutateTournamentGame(f.tournamentId, g.gameId, 2, "exclude");
      const results = await Promise.allSettled([
        mutateTournamentGame(f.tournamentId, g.gameId, 3, "restore"),
        saveTournament(f.tournamentId, {
          name: "좁은 기간",
          startsOn: "2026-10-20",
          endsOn: null,
          status: "completed",
        }),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const bad = await state.pool!.query(
        "SELECT g.id FROM tournament_games g JOIN tournaments t ON t.id=g.tournament_id WHERE g.excluded_at IS NULL AND g.review_state='confirmed' AND g.kind='official' AND (g.played_at<t.starts_on OR g.played_at>t.ends_on)",
      );
      expect(bad.rows).toHaveLength(0);
    });
    it("rechecks account links after waiting on a concurrent relink", async () => {
      const f = await tournamentFixture(),
        owner = await createTestSession("owner");
      const g = await submitTournamentFixture(owner, f.context);
      await linkTournamentFixture(f.players);
      const blocker = await state.pool!.connect();
      try {
        await blocker.query("BEGIN");
        await blocker.query(
          "UPDATE riot_accounts SET member_id=NULL WHERE puuid='puuid-1'",
        );
        const attempt = Promise.allSettled([
          mutateTournamentGame(f.tournamentId, g.gameId, 1, "confirm"),
        ]);
        await delay(60);
        await blocker.query("COMMIT");
        expect((await attempt)[0].status).toBe("rejected");
        expect(
          (
            await state.pool!.query(
              "SELECT review_state FROM tournament_games WHERE id=$1",
              [g.gameId],
            )
          ).rows[0].review_state,
        ).toBe("pending_review");
      } finally {
        await blocker.query("ROLLBACK");
        blocker.release();
      }
    });
    it("commits only one owner in a concurrent inhouse/tournament hash race", async () => {
      const f = await tournamentFixture(),
        owner = await createTestSession("owner");
      const bytes = replayBytes();
      const results = await Promise.allSettled([
        submitTournamentFixture(owner, f.context, bytes),
        ingestReplay({
          bytes,
          blobUrl: "https://example.invalid/race.rofl",
          originalFilename: "race.rofl",
          lastModified: null,
        }),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const counts = (
        await state.pool!.query(
          "SELECT (SELECT count(*)::int FROM replay_registry) AS registry, (SELECT count(*)::int FROM games)+(SELECT count(*)::int FROM tournament_games) AS games, (SELECT count(*)::int FROM game_participants)+(SELECT count(*)::int FROM tournament_game_participants) AS participants",
        )
      ).rows[0];
      expect(counts).toEqual({ registry: 1, games: 1, participants: 10 });
    });
    it("accepts period boundaries and late submissions but rechecks a changed period after an upload waits", async () => {
      const f = await tournamentFixture(),
        owner = await createTestSession("owner");
      await saveTournament(f.tournamentId, {
        name: "종료 대회",
        startsOn: "2026-10-01",
        endsOn: "2026-10-31",
        status: "completed",
      });
      for (const [i, playedAt] of ["2026-10-01", "2026-10-31"].entries())
        await submitTournamentFixture(
          owner,
          { ...f.context, playedAt },
          replayBytes({ metadata: { gameLength: 1800000 + i } }),
        );
      for (const playedAt of ["2026-09-30", "2026-11-01"])
        await expect(
          tournamentReservation(owner, { ...f.context, playedAt }),
        ).rejects.toThrow("기간 밖");
      await submitTournamentFixture(
        owner,
        { ...f.context, kind: "scrim", playedAt: "2026-09-30" },
        replayBytes({ metadata: { gameLength: 1800002 } }),
      );
      const pending = await tournamentReservation(owner, f.context);
      const blocker = await state.pool!.connect();
      try {
        await blocker.query("BEGIN");
        await blocker.query(
          "UPDATE tournaments SET starts_on='2026-10-20' WHERE id=$1",
          [f.tournamentId],
        );
        const attempt = Promise.allSettled([
          ingestTournamentReplay({
            ...pending,
            actor: owner,
            context: f.context,
            bytes: replayBytes(),
            originalFilename: "period.rofl",
            lastModified: null,
          }),
        ]);
        await delay(60);
        await blocker.query("COMMIT");
        expect((await attempt)[0].status).toBe("rejected");
        expect(
          (
            await state.pool!.query(
              "SELECT count(*)::int AS total FROM tournament_games",
            )
          ).rows[0].total,
        ).toBe(3);
      } finally {
        await blocker.query("ROLLBACK");
        blocker.release();
      }
    });
    it("recovers from a real deadlock between confirmation and in-house ingestion and commits one attribution/audit", async () => {
      const f = await tournamentFixture();
      const owner = await createTestSession("owner");
      state.fallback = owner.token;
      await db.insert(riotAccounts).values(
        f.players.map((player, i) => ({
          id: `00000000-0000-4000-8000-${(i === 0 ? 2 : i === 9 ? 1 : i + 2).toString(16).padStart(12, "0")}`,
          puuid: `puuid-${i + 1}`,
          gameName: `Player${i + 1}`,
          tagLine: "KR1",
          memberId: player.id,
        })),
      );
      const official = await submitTournamentFixture(owner, f.context);
      const pending = await createPendingUpload(
        owner.token,
        owner,
        "concurrent.rofl",
      );
      const blobUrl = `https://example.invalid/${pending.pathname}`;
      await claimPendingUpload(pending.uploadId, blobUrl);
      const gate = await state.pool!.connect();
      const attempts: Promise<unknown>[] = [];
      const operation = new AsyncLocalStorage<string>();
      const errors: { operation: string | undefined; code: string | null }[] =
        [];
      const transaction = db.transaction.bind(db);
      const spy = vi
        .spyOn(db, "transaction")
        .mockImplementation(async (...args) => {
          try {
            return await transaction(...args);
          } catch (error) {
            errors.push({
              operation: operation.getStore(),
              code: postgresErrorCode(error),
            });
            throw error;
          }
        });
      async function waitFor(query: string) {
        const end = Date.now() + 3000;
        while (Date.now() < end) {
          if ((await state.pool!.query(query)).rows.length) return;
          await delay(10);
        }
        throw new Error("Expected lock barrier was not reached");
      }
      try {
        // Hold ingestion immediately after its first account lock. The next
        // PUUID has the smaller UUID, so confirmation acquires it first.
        await state.pool!
          .query(`CREATE FUNCTION test_ingest_account_barrier() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.puuid='puuid-1' THEN PERFORM pg_advisory_xact_lock(644201); END IF; RETURN NEW; END $$;
          CREATE TRIGGER test_ingest_account_barrier BEFORE UPDATE ON riot_accounts FOR EACH ROW EXECUTE FUNCTION test_ingest_account_barrier()`);
        await gate.query("SELECT pg_advisory_lock(644201)");
        const upload = operation.run("upload", () =>
          ingestReplay({
            actor: owner,
            uploadId: pending.uploadId,
            blobUrl,
            bytes: replayBytes({ metadata: { gameLength: 1834568 } }),
            originalFilename: "concurrent.rofl",
            lastModified: null,
          }),
        );
        attempts.push(upload);
        void upload.catch(() => {});
        await waitFor(
          "SELECT pid FROM pg_locks WHERE locktype='advisory' AND objid=644201 AND NOT granted",
        );
        const confirm = operation.run("confirm", () =>
          mutateTournamentGame(f.tournamentId, official.gameId, 1, "confirm"),
        );
        attempts.push(confirm);
        void confirm.catch(() => {});
        await waitFor(
          "SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%riot_accounts%for share%'",
        );
        await gate.query("SELECT pg_advisory_unlock(644201)");
        expect(
          (await Promise.allSettled(attempts)).map((r) => r.status),
        ).toEqual(["fulfilled", "fulfilled"]);
        // PostgreSQL chooses the victim; either operation may need the retry.
        expect(errors).toContainEqual({
          operation: expect.stringMatching(/^(confirm|upload)$/),
          code: "40P01",
        });
        expect(
          (
            await state.pool!.query(
              "SELECT review_state, revision FROM tournament_games WHERE id=$1",
              [official.gameId],
            )
          ).rows,
        ).toEqual([{ review_state: "confirmed", revision: 2 }]);
        expect(
          (
            await state.pool!.query(
              "SELECT count(*)::int AS total FROM tournament_game_participants WHERE game_id=$1 AND roster_member_id IS NOT NULL AND member_id_snapshot IS NOT NULL",
              [official.gameId],
            )
          ).rows,
        ).toEqual([{ total: 10 }]);
        expect(
          (
            await state.pool!.query(
              "SELECT count(*)::int AS total FROM audit_logs WHERE action='tournament.game_confirm' AND target_id=$1",
              [official.gameId],
            )
          ).rows,
        ).toEqual([{ total: 1 }]);
        expect(
          (await state.pool!.query("SELECT count(*)::int AS total FROM games"))
            .rows,
        ).toEqual([{ total: 1 }]);
      } finally {
        await gate.query("SELECT pg_advisory_unlock(644201)");
        await Promise.allSettled(attempts);
        spy.mockRestore();
        await state.pool!.query(
          "DROP TRIGGER IF EXISTS test_ingest_account_barrier ON riot_accounts; DROP FUNCTION IF EXISTS test_ingest_account_barrier()",
        );
        gate.release();
      }
    }, 20_000);

    it("drains an active writer before pausing new reservations and cleanup claims, then resumes existing pending", async () => {
      await tournamentFixture();
      const owner = await createTestSession("owner");
      const pending = await createPendingUpload(
        owner.token,
        owner,
        "pending.rofl",
      );
      const writer = await state.pool!.connect();
      let paused = false;
      try {
        await writer.query("BEGIN");
        const inserted = await writer.query(
          "INSERT INTO games(file_hash,blob_url,played_at,played_at_source) VALUES($1,'https://example.invalid/drain.rofl','2026-10-01','upload') RETURNING id",
          ["c".repeat(64)],
        );
        const pause = state
          .pool!.query("UPDATE replay_storage_policy SET paused=true")
          .then(() => {
            paused = true;
          });
        await delay(60);
        expect(paused).toBe(false);
        await writer.query("COMMIT");
        await pause;
        await expect(
          claimPendingUpload(
            pending.uploadId,
            "https://example.invalid/pending.rofl",
          ),
        ).rejects.toThrow();
        await expect(
          state.pool!.query(
            "UPDATE pending_uploads SET state='cleaning' WHERE id=$1",
            [pending.uploadId],
          ),
        ).rejects.toThrow("paused");
        const budgetBefore = await state.pool!.query(
          "SELECT * FROM request_budgets ORDER BY key",
        );
        await expect(
          createPendingUpload(owner.token, owner, "blocked.rofl"),
        ).rejects.toThrow();
        expect(
          (
            await state.pool!.query(
              "SELECT * FROM request_budgets ORDER BY key",
            )
          ).rows,
        ).toEqual(budgetBefore.rows);
        expect(
          (
            await state.pool!.query(
              "SELECT inhouse_game_id FROM replay_registry",
            )
          ).rows,
        ).toEqual([{ inhouse_game_id: inserted.rows[0].id }]);
        await state.pool!.query(
          "UPDATE replay_storage_policy SET paused=false,tournament_enabled=false",
        );
        expect(
          await claimPendingUpload(
            pending.uploadId,
            "https://example.invalid/pending.rofl",
          ),
        ).toBe(true);
      } finally {
        await writer.query("ROLLBACK");
        writer.release();
        await state.pool!.query(
          "UPDATE replay_storage_policy SET paused=false",
        );
      }
    });
  },
);
