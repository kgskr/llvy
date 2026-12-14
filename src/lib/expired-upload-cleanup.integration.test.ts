import { createTestSession } from "@/test/auth";
import { ownerActor } from "@/test/actor";
import { del, list } from "@vercel/blob";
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
  adminGrants,
  authAccounts,
  auditLogs,
  games,
  pendingUploads,
} from "@/db/schema";
import {
  client,
  db,
  migrateTestDatabase,
  resetTestDatabase,
} from "@/test/database";

vi.mock("server-only", () => ({}));
vi.mock("@/db", async () => ({ db: (await import("@/test/database")).db }));
vi.mock("@vercel/blob", () => ({ del: vi.fn(), list: vi.fn() }));

import { reconcileExpiredUploads } from "./expired-upload-cleanup";
import { createPendingUpload, getPendingUpload } from "./pending-upload-store";
import { recordAudit } from "./audit";
import type { Actor } from "./auth";

const origin = "https://test.private.blob.vercel-storage.com";

beforeAll(migrateTestDatabase, 30_000);
afterEach(() => {
  vi.useRealTimers();
});
beforeEach(async () => {
  vi.resetAllMocks();
  await resetTestDatabase();
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "vercel_blob_rw_test_secret");
  vi.stubEnv("BLOB_ACCESS", "private");
  vi.mocked(list).mockResolvedValue({
    blobs: [],
    cursor: undefined,
    hasMore: false,
  });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await client.close();
});

async function agedBinding(session: string, actor: Actor = ownerActor) {
  const binding = await createPendingUpload(session, actor);
  await db
    .update(pendingUploads)
    .set({ expiresAt: new Date(Date.now() - 2 * 86_400_000) })
    .where(eq(pendingUploads.id, binding.uploadId));
  return binding;
}

async function terminalLogs(uploadId: string) {
  return db
    .select()
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.action, "replay.processed"),
        eq(auditLogs.requestId, uploadId),
      ),
    );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function exactListing(binding: { pathname: string }) {
  const url = `${origin}/${binding.pathname}`;
  return {
    blobs: [
      {
        url,
        downloadUrl: url,
        pathname: binding.pathname,
        size: 5,
        uploadedAt: new Date(),
        etag: "etag-cleanup-deadline",
      },
    ],
    cursor: undefined,
    hasMore: false,
  };
}

describe("expired upload reconciliation", () => {
  it("deletes an abandoned exact-path Blob and its binding", async () => {
    const binding = await agedBinding("abandoned");
    const url = `${origin}/${binding.pathname}`;
    vi.mocked(list).mockResolvedValue({
      blobs: [
        {
          url,
          downloadUrl: url,
          pathname: binding.pathname,
          size: 5,
          uploadedAt: new Date(),
          etag: "etag-abandoned",
        },
      ],
      cursor: undefined,
      hasMore: false,
    });

    expect(await reconcileExpiredUploads()).toEqual({
      examined: 1,
      removed: 1,
      failed: 0,
    });
    expect(del).toHaveBeenCalledExactlyOnceWith(url, {
      token: "vercel_blob_rw_test_secret",
      abortSignal: expect.any(AbortSignal),
    });
    expect(await getPendingUpload(binding.uploadId)).toBeNull();
    expect(await terminalLogs(binding.uploadId)).toEqual([
      expect.objectContaining({
        actorRole: "owner",
        actorName: ownerActor.name,
        targetType: "upload",
        targetId: binding.uploadId,
        requestId: binding.uploadId,
        result: "failure",
        after: {
          reason: "upload_expired",
          channel: "browser",
          originalFilename: null,
        },
      }),
    ]);
  });

  it.each([true, false])(
    "keeps a committed game’s Blob after lost processing state (excluded=%s)",
    async (excluded) => {
      const binding = await agedBinding("committed");
      const url = `${origin}/${binding.pathname}`;
      await db
        .update(pendingUploads)
        .set({ state: "processing", blobUrl: url })
        .where(eq(pendingUploads.id, binding.uploadId));
      const [game] = await db
        .insert(games)
        .values({
          fileHash: "committed-hash",
          excludedAt: excluded ? new Date() : null,
          blobUrl: url,
          playedAt: "2026-10-05",
          playedAtSource: "upload",
        })
        .returning({ id: games.id });

      expect(await reconcileExpiredUploads()).toMatchObject({ removed: 1 });
      expect(list).not.toHaveBeenCalled();
      expect(del).not.toHaveBeenCalled();
      expect(await getPendingUpload(binding.uploadId)).toBeNull();
      expect(await terminalLogs(binding.uploadId)).toEqual([
        expect.objectContaining({
          actorRole: "owner",
          targetId: binding.uploadId,
          requestId: binding.uploadId,
          result: "success",
          after: {
            gameId: game.id,
            reason: "reconciled_commit",
            channel: "browser",
            originalFilename: null,
          },
        }),
      ]);
      expect((await db.select().from(games))[0].blobUrl).toBe(url);
    },
  );

  it("retains a retryable binding when Blob deletion fails", async () => {
    const binding = await agedBinding("retry");
    const url = `${origin}/${binding.pathname}`;
    vi.mocked(list).mockResolvedValue({
      blobs: [
        {
          url,
          downloadUrl: url,
          pathname: binding.pathname,
          size: 5,
          uploadedAt: new Date(),
          etag: "etag-retry",
        },
      ],
      cursor: undefined,
      hasMore: false,
    });
    vi.mocked(del).mockRejectedValueOnce(new Error("temporary outage"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await reconcileExpiredUploads()).toMatchObject({
      failed: 1,
      removed: 0,
    });
    expect(await getPendingUpload(binding.uploadId)).toMatchObject({
      state: "failed",
    });
    expect(await terminalLogs(binding.uploadId)).toHaveLength(0);
    expect(await reconcileExpiredUploads()).toMatchObject({
      failed: 0,
      removed: 1,
    });
    expect(await terminalLogs(binding.uploadId)).toHaveLength(1);
    log.mockRestore();
  });

  it("does not touch fresh bindings", async () => {
    const binding = await createPendingUpload("fresh", ownerActor);
    expect(await reconcileExpiredUploads()).toMatchObject({ examined: 0 });
    expect(await getPendingUpload(binding.uploadId)).not.toBeNull();
    expect(list).not.toHaveBeenCalled();
    expect(del).not.toHaveBeenCalled();
  });

  it("refuses a foreign URL returned by the Blob listing", async () => {
    const binding = await agedBinding("foreign");
    vi.mocked(list).mockResolvedValue({
      blobs: [
        {
          url: `https://foreign.private.blob.vercel-storage.com/${binding.pathname}`,
          downloadUrl: "https://foreign.private.blob.vercel-storage.com/file",
          pathname: binding.pathname,
          size: 5,
          uploadedAt: new Date(),
          etag: "etag-foreign",
        },
      ],
      cursor: undefined,
      hasMore: false,
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await reconcileExpiredUploads()).toMatchObject({
      failed: 1,
      removed: 0,
    });
    expect(del).not.toHaveBeenCalled();
    expect(await getPendingUpload(binding.uploadId)).not.toBeNull();
    expect(await terminalLogs(binding.uploadId)).toHaveLength(0);
    log.mockRestore();
  });

  it("records abandoned uploads using the stored administrator identity even after revocation and renaming", async () => {
    const actor = await createTestSession("admin", { name: "김이전관리자" });
    const binding = await agedBinding("revoked-abandoned", actor);
    await db
      .update(adminGrants)
      .set({ revokedAt: new Date() })
      .where(eq(adminGrants.id, actor.adminGrantId!));
    await db
      .update(authAccounts)
      .set({ displayName: "김현재이름" })
      .where(eq(authAccounts.id, actor.accountId));

    expect(await reconcileExpiredUploads()).toMatchObject({
      removed: 1,
      failed: 0,
    });
    expect(await terminalLogs(binding.uploadId)).toEqual([
      expect.objectContaining({
        actorRole: "admin",
        actorAccountId: actor.accountId,
        actorAdminGrantId: actor.adminGrantId,
        actorName: "김이전관리자",
        requestId: binding.uploadId,
        result: "failure",
        after: {
          reason: "upload_expired",
          channel: "browser",
          originalFilename: null,
        },
      }),
    ]);
    expect(await getPendingUpload(binding.uploadId)).toBeNull();
    expect(del).not.toHaveBeenCalled();
  });

  it("reconciles legacy bindings with unknown actor metadata", async () => {
    const binding = await agedBinding("legacy-unknown-actor");
    await db
      .update(pendingUploads)
      .set({
        actorRole: null,
        actorName: null,
        actorMemberId: null,
        actorCredentialId: null,
        actorAccountId: null,
        actorDiscordUserId: null,
        actorAdminGrantId: null,
      })
      .where(eq(pendingUploads.id, binding.uploadId));
    expect(await reconcileExpiredUploads()).toMatchObject({
      removed: 1,
      failed: 0,
    });
    expect(await terminalLogs(binding.uploadId)).toEqual([
      expect.objectContaining({
        actorRole: null,
        actorName: null,
        actorMemberId: null,
        actorCredentialId: null,
        requestId: binding.uploadId,
        result: "failure",
      }),
    ]);
  });

  it("preserves a known legacy member/credential snapshot during cleanup", async () => {
    const binding = await agedBinding("legacy-known-actor");
    const memberId = crypto.randomUUID();
    const credentialId = crypto.randomUUID();
    await db
      .update(pendingUploads)
      .set({
        actorRole: "admin",
        actorName: "이전 관리자",
        actorMemberId: memberId,
        actorCredentialId: credentialId,
        actorAccountId: null,
        actorDiscordUserId: null,
        actorAdminGrantId: null,
      })
      .where(eq(pendingUploads.id, binding.uploadId));
    expect(await reconcileExpiredUploads()).toMatchObject({
      removed: 1,
      failed: 0,
    });
    expect(await terminalLogs(binding.uploadId)).toEqual([
      expect.objectContaining({
        actorMemberId: memberId,
        actorCredentialId: credentialId,
        actorAccountId: null,
        actorName: "이전 관리자",
      }),
    ]);
    expect(del).not.toHaveBeenCalled();
  });

  it.each(["success", "failure", "duplicate"] as const)(
    "preserves a prior %s terminal event and does not duplicate logs on retries",
    async (result) => {
      const binding = await agedBinding(`terminal-${result}`);
      await recordAudit(ownerActor, {
        action: "replay.processed",
        targetType: "upload",
        targetId: binding.uploadId,
        requestId: binding.uploadId,
        result,
        after: { reason: "original_terminal_event" },
      });
      const originalLogs = await terminalLogs(binding.uploadId);
      expect(await reconcileExpiredUploads()).toMatchObject({
        removed: 1,
        failed: 0,
      });
      expect(await terminalLogs(binding.uploadId)).toEqual(originalLogs);
      expect(await reconcileExpiredUploads()).toEqual({
        examined: 0,
        removed: 0,
        failed: 0,
      });
      expect(await terminalLogs(binding.uploadId)).toEqual(originalLogs);
    },
  );

  it("keeps a canonical game and its original terminal audit without creating a reconciliation event", async () => {
    const binding = await agedBinding("committed-with-terminal");
    const url = `${origin}/${binding.pathname}`;
    const [game] = await db
      .insert(games)
      .values({
        fileHash: "committed-with-terminal-hash",
        blobUrl: url,
        playedAt: "2026-10-05",
        playedAtSource: "upload",
      })
      .returning({ id: games.id });
    await recordAudit(ownerActor, {
      action: "replay.processed",
      targetType: "upload",
      targetId: binding.uploadId,
      requestId: binding.uploadId,
      result: "success",
      after: { gameId: game.id },
    });
    const originalLogs = await terminalLogs(binding.uploadId);
    expect(await reconcileExpiredUploads()).toMatchObject({
      removed: 1,
      failed: 0,
    });
    expect(list).not.toHaveBeenCalled();
    expect(del).not.toHaveBeenCalled();
    expect(await terminalLogs(binding.uploadId)).toEqual(originalLogs);
    expect(
      await db.select().from(games).where(eq(games.id, game.id)),
    ).toHaveLength(1);
  });

  it("retains the binding when terminal audit insertion fails after Blob deletion and records one event on retry", async () => {
    const binding = await agedBinding("audit-retry");
    const url = `${origin}/${binding.pathname}`;
    vi.mocked(list).mockResolvedValueOnce({
      blobs: [
        {
          url,
          downloadUrl: url,
          pathname: binding.pathname,
          size: 5,
          uploadedAt: new Date(),
          etag: "etag-audit-retry",
        },
      ],
      cursor: undefined,
      hasMore: false,
    });
    await client.exec(`
      CREATE FUNCTION reject_cleanup_test_audit() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'test terminal audit failure'; END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER reject_cleanup_test_audit BEFORE INSERT ON audit_logs
      FOR EACH ROW EXECUTE FUNCTION reject_cleanup_test_audit();
    `);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await reconcileExpiredUploads()).toEqual({
        examined: 1,
        removed: 0,
        failed: 1,
      });
      expect(del).toHaveBeenCalledExactlyOnceWith(url, {
        token: "vercel_blob_rw_test_secret",
        abortSignal: expect.any(AbortSignal),
      });
      expect(await getPendingUpload(binding.uploadId)).toMatchObject({
        state: "failed",
        cleanupClaimedAt: null,
      });
      expect(await terminalLogs(binding.uploadId)).toHaveLength(0);
    } finally {
      await client.exec(
        "DROP TRIGGER reject_cleanup_test_audit ON audit_logs; DROP FUNCTION reject_cleanup_test_audit();",
      );
      log.mockRestore();
    }
    expect(await reconcileExpiredUploads()).toEqual({
      examined: 1,
      removed: 1,
      failed: 0,
    });
    expect(del).toHaveBeenCalledTimes(1);
    expect(await getPendingUpload(binding.uploadId)).toBeNull();
    expect(await terminalLogs(binding.uploadId)).toEqual([
      expect.objectContaining({
        requestId: binding.uploadId,
        result: "failure",
        after: {
          reason: "upload_expired",
          channel: "browser",
          originalFilename: null,
        },
      }),
    ]);
    expect(await reconcileExpiredUploads()).toEqual({
      examined: 0,
      removed: 0,
      failed: 0,
    });
    expect(await terminalLogs(binding.uploadId)).toHaveLength(1);
  });

  it("does not delete or log when another cleanup claim replaces this worker's claim", async () => {
    const binding = await agedBinding("replaced-claim");
    const replacementClaim = new Date(Date.now() + 1000);
    vi.mocked(list).mockImplementationOnce(async () => {
      await db
        .update(pendingUploads)
        .set({ cleanupClaimedAt: replacementClaim })
        .where(eq(pendingUploads.id, binding.uploadId));
      return { blobs: [], cursor: undefined, hasMore: false };
    });
    expect(await reconcileExpiredUploads()).toEqual({
      examined: 1,
      removed: 0,
      failed: 0,
    });
    expect(await getPendingUpload(binding.uploadId)).toMatchObject({
      state: "cleaning",
      cleanupClaimedAt: replacementClaim,
    });
    expect(await terminalLogs(binding.uploadId)).toHaveLength(0);
  });

  it.each(["list", "delete"] as const)(
    "times out a stalled Blob %s, ignores its late result and permits retry",
    async (operation) => {
      const binding = await agedBinding(`stalled-${operation}`);
      const started = deferred<void>();
      const lateList = deferred<Awaited<ReturnType<typeof list>>>();
      const lateDelete = deferred<void>();
      let signal: AbortSignal | undefined;
      if (operation === "list") {
        vi.mocked(list).mockImplementationOnce((options) => {
          signal = options?.abortSignal;
          started.resolve();
          return lateList.promise;
        });
      } else {
        vi.mocked(list).mockResolvedValueOnce(exactListing(binding));
        vi.mocked(del).mockImplementationOnce((_url, options) => {
          signal = options?.abortSignal;
          started.resolve();
          return lateDelete.promise;
        });
      }
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      vi.useFakeTimers({
        toFake: ["setTimeout", "clearTimeout", "performance"],
      });
      try {
        const cleanup = reconcileExpiredUploads();
        await started.promise;
        await vi.advanceTimersByTimeAsync(4_999);
        expect(signal?.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(await cleanup).toEqual({ examined: 1, removed: 0, failed: 1 });
        expect(signal?.aborted).toBe(true);
        expect(await getPendingUpload(binding.uploadId)).toMatchObject({
          state: "failed",
          cleanupClaimedAt: null,
        });
        expect(await terminalLogs(binding.uploadId)).toHaveLength(0);

        // Both mocks ignore cancellation and complete only after the worker
        // returned. No continuation may delete or finalize this binding.
        lateList.resolve(exactListing(binding));
        lateDelete.resolve();
        await Promise.all([lateList.promise, lateDelete.promise]);
        expect(del).toHaveBeenCalledTimes(operation === "delete" ? 1 : 0);
        expect(await getPendingUpload(binding.uploadId)).toMatchObject({
          state: "failed",
          cleanupClaimedAt: null,
        });
        expect(await terminalLogs(binding.uploadId)).toHaveLength(0);
      } finally {
        vi.useRealTimers();
        log.mockRestore();
      }
      expect(await reconcileExpiredUploads()).toEqual({
        examined: 1,
        removed: 1,
        failed: 0,
      });
      expect(await getPendingUpload(binding.uploadId)).toBeNull();
      expect(await terminalLogs(binding.uploadId)).toHaveLength(1);
    },
  );

  it("does not reset a replacement claim or alter a prior terminal audit after timeout", async () => {
    const binding = await agedBinding("replaced-timeout");
    await recordAudit(ownerActor, {
      action: "replay.processed",
      targetType: "upload",
      targetId: binding.uploadId,
      requestId: binding.uploadId,
      result: "duplicate",
      after: { reason: "existing_terminal_event" },
    });
    const originalLogs = await terminalLogs(binding.uploadId);
    const replacement = new Date(Date.now() + 1_000);
    const started = deferred<void>();
    const lateList = deferred<Awaited<ReturnType<typeof list>>>();
    vi.mocked(list).mockImplementationOnce(() => {
      started.resolve();
      return lateList.promise;
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      const cleanup = reconcileExpiredUploads();
      await started.promise;
      await db
        .update(pendingUploads)
        .set({ cleanupClaimedAt: replacement })
        .where(eq(pendingUploads.id, binding.uploadId));
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await cleanup).toEqual({ examined: 1, removed: 0, failed: 1 });
      lateList.resolve(exactListing(binding));
      await lateList.promise;
      expect(await getPendingUpload(binding.uploadId)).toMatchObject({
        state: "cleaning",
        cleanupClaimedAt: replacement,
      });
      expect(del).not.toHaveBeenCalled();
      expect(await terminalLogs(binding.uploadId)).toEqual(originalLogs);
    } finally {
      vi.useRealTimers();
      log.mockRestore();
    }
  });

  it("stops admitting rows after fifty monotonic seconds while preserving partial progress and retryable claims", async () => {
    const bindings: Awaited<ReturnType<typeof agedBinding>>[] = [];
    for (let index = 0; index < 12; index++) {
      const binding = await agedBinding(`batch-deadline-${index}`);
      await db
        .update(pendingUploads)
        .set({
          expiresAt: new Date(Date.now() - 2 * 86_400_000 + index * 1_000),
        })
        .where(eq(pendingUploads.id, binding.uploadId));
      bindings.push(binding);
    }
    const starts = Array.from({ length: 10 }, () => deferred<void>());
    let stalled = 0;
    vi.mocked(list).mockImplementation((options) => {
      if (options?.prefix === bindings[0].pathname)
        return Promise.resolve(exactListing(bindings[0]));
      starts[stalled++].resolve();
      return new Promise(() => {});
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      const cleanup = reconcileExpiredUploads();
      for (const start of starts) {
        await start.promise;
        await vi.advanceTimersByTimeAsync(5_000);
      }
      expect(await cleanup).toEqual({ examined: 12, removed: 1, failed: 10 });
      expect(list).toHaveBeenCalledTimes(11);
      expect(del).toHaveBeenCalledTimes(1);
      expect(await getPendingUpload(bindings[0].uploadId)).toBeNull();
      expect(await terminalLogs(bindings[0].uploadId)).toHaveLength(1);
      for (const binding of bindings.slice(1, 11)) {
        expect(await getPendingUpload(binding.uploadId)).toMatchObject({
          state: "failed",
          cleanupClaimedAt: null,
        });
        expect(await terminalLogs(binding.uploadId)).toHaveLength(0);
      }
      expect(await getPendingUpload(bindings[11].uploadId)).toMatchObject({
        state: "pending",
        cleanupClaimedAt: null,
      });
      expect(await terminalLogs(bindings[11].uploadId)).toHaveLength(0);
    } finally {
      vi.useRealTimers();
      log.mockRestore();
    }
    vi.mocked(list).mockResolvedValue({
      blobs: [],
      cursor: undefined,
      hasMore: false,
    });
    expect(await reconcileExpiredUploads()).toEqual({
      examined: 11,
      removed: 11,
      failed: 0,
    });
    expect(await db.select().from(pendingUploads)).toHaveLength(0);
  });
});
