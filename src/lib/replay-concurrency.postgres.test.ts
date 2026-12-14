import { setTimeout as delay } from "node:timers/promises";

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
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => ({ value: state.fallback }),
  }),
}));
vi.mock("@/db", async () => {
  const connectionString = process.env.REPLAY_INGEST_POSTGRES_TEST_URL;
  if (!connectionString) return { db: undefined };
  const url = new URL(connectionString);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.hostname !== "127.0.0.1" ||
    url.pathname !== "/replay_ingest_test" ||
    url.search ||
    url.hash
  )
    throw new Error(
      "Ingestion tests require a disposable local replay_ingest_test database.",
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
import { ingestReplay } from "./ingest";
import {
  createPendingUpload,
  claimPendingUpload,
} from "./pending-upload-store";
import { replayBytes } from "@/test/replay";

describe.skipIf(!process.env.REPLAY_INGEST_POSTGRES_TEST_URL)(
  "PostgreSQL replay concurrency",
  () => {
    beforeAll(async () => {
      await migrate(db as never, { migrationsFolder: "drizzle" });
      await migrate(db as never, { migrationsFolder: "drizzle" });
      expect(
        (
          await state.pool!.query(
            "SELECT tablename FROM pg_tables WHERE schemaname='public' AND (tablename LIKE 'tournament%' OR tablename='replay_registry')",
          )
        ).rows,
      ).toEqual([]);
    }, 30_000);
    beforeEach(async () => {
      await state.pool!.query(
        "TRUNCATE games, riot_accounts, pending_uploads, members, auth_accounts, audit_logs, request_budgets CASCADE",
      );
      await prepareOwnerFixture();
      state.fallback = (await createTestSession("owner")).token;
    });
    afterAll(async () => {
      vi.unstubAllEnvs();
      await state.pool?.end();
    });
    it("serializes duplicate web and desktop ingestion and retains excluded originals", async () => {
      const input = {
        actor: await createTestSession("owner"),
        bytes: replayBytes(),
        originalFilename: "race.rofl",
        lastModified: null,
      };
      const finalize = vi.fn();
      const results = await Promise.all([
        ingestReplay({ ...input, blobUrl: "https://example.invalid/web.rofl" }),
        ingestReplay({
          ...input,
          blobUrl: "https://example.invalid/device.rofl",
          desktop: { lock: async () => {}, finalize },
        }),
      ]);
      expect(results[0].gameId).toBe(results[1].gameId);
      expect(results.filter((r) => r.duplicate)).toHaveLength(1);
      expect(finalize).toHaveBeenCalledTimes(1);
      const original = await state.pool!.query(
        "UPDATE games SET excluded_at=now() RETURNING id,blob_url",
      );
      expect(original.rowCount).toBe(1);
      expect(
        await ingestReplay({
          ...input,
          blobUrl: "https://example.invalid/retry.rofl",
        }),
      ).toEqual({ gameId: results[0].gameId, duplicate: true });
      expect(
        (await state.pool!.query("SELECT id,blob_url FROM games")).rows,
      ).toEqual(original.rows);
      expect(
        (
          await state.pool!.query(
            "SELECT count(*)::int AS n FROM game_participants",
          )
        ).rows[0].n,
      ).toBe(10);
    });
    it("drains an active writer before pausing new reservations and cleanup claims, then resumes existing pending", async () => {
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
        expect((await state.pool!.query("SELECT id FROM games")).rows).toEqual([
          { id: inserted.rows[0].id },
        ]);
        await state.pool!.query(
          "UPDATE replay_storage_policy SET paused=false",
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
