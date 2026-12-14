import { createTestSession } from "@/test/auth";
import { ownerActor } from "@/test/actor";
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

import { pendingUploads, requestBudgets } from "@/db/schema";
import {
  client,
  db,
  migrateTestDatabase,
  resetTestDatabase,
} from "@/test/database";

vi.mock("server-only", () => ({}));
vi.mock("@/db", async () => ({ db: (await import("@/test/database")).db }));

import { budgetKey } from "./request-budget";
import { PENDING_UPLOAD_TTL_MS } from "./limits";
import { hashNonce, replayPathname } from "./pending-upload";
import {
  claimPendingUpload,
  createPendingUpload,
  finishPendingUpload,
  getPendingUpload,
  UploadBudgetExceeded,
} from "./pending-upload-store";

beforeAll(migrateTestDatabase, 30_000);
beforeEach(resetTestDatabase);
afterEach(() => vi.unstubAllEnvs());
afterAll(() => client.close());

describe("pending upload persistence", () => {
  it("stores only a nonce hash and binds the generated pathname with an expiry", async () => {
    const before = Date.now();
    const binding = await createPendingUpload("test-session", ownerActor);
    const stored = await getPendingUpload(binding.uploadId);
    expect(stored).toMatchObject({
      id: binding.uploadId,
      nonceHash: hashNonce(binding.nonce),
      pathname: replayPathname(binding.uploadId),
      state: "pending",
      blobUrl: null,
    });
    expect(stored?.nonceHash).not.toBe(binding.nonce);
    expect(stored?.expiresAt.getTime()).toBeGreaterThanOrEqual(
      before + PENDING_UPLOAD_TTL_MS,
    );
    expect(stored?.expiresAt.getTime()).toBeLessThanOrEqual(
      Date.now() + PENDING_UPLOAD_TTL_MS,
    );
    expect(await getPendingUpload(randomUUID())).toBeNull();
  });

  it("allows exactly one overlapping claim and keeps that request's Blob URL", async () => {
    const { uploadId } = await createPendingUpload("test-session", ownerActor);
    const urls = [
      "https://example.invalid/a.rofl",
      "https://example.invalid/b.rofl",
    ];
    const claims = await Promise.all(
      urls.map((url) => claimPendingUpload(uploadId, url)),
    );
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(await getPendingUpload(uploadId)).toMatchObject({
      state: "processing",
      blobUrl: urls[claims.indexOf(true)],
    });
    expect(
      await claimPendingUpload(uploadId, "https://example.invalid/again.rofl"),
    ).toBe(false);
  });

  it.each(["processed", "failed"] as const)(
    "never allows a %s upload to be claimed again",
    async (state) => {
      const { uploadId } = await createPendingUpload(
        "test-session",
        ownerActor,
      );
      expect(
        await claimPendingUpload(uploadId, "https://example.invalid/game.rofl"),
      ).toBe(true);
      await finishPendingUpload(uploadId, state);
      expect(await getPendingUpload(uploadId)).toMatchObject({ state });
      expect(
        await claimPendingUpload(
          uploadId,
          "https://example.invalid/retry.rofl",
        ),
      ).toBe(false);
    },
  );

  it("rejects expired and unknown bindings without changing them", async () => {
    const { uploadId } = await createPendingUpload("test-session", ownerActor);
    await db
      .update(pendingUploads)
      .set({ expiresAt: new Date(Date.now() - 1) })
      .where(eq(pendingUploads.id, uploadId));
    expect(
      await claimPendingUpload(
        uploadId,
        "https://example.invalid/expired.rofl",
      ),
    ).toBe(false);
    expect(
      await claimPendingUpload(
        randomUUID(),
        "https://example.invalid/missing.rofl",
      ),
    ).toBe(false);
    expect(await getPendingUpload(uploadId)).toMatchObject({
      state: "pending",
      blobUrl: null,
    });
  });

  it("enforces the account budget across concurrent reservations", async () => {
    vi.stubEnv("UPLOAD_QUOTA_ENABLED", "true");
    const attempts = await Promise.allSettled(
      Array.from({ length: 65 }, () =>
        createPendingUpload("one-session", ownerActor),
      ),
    );
    expect(
      attempts.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(60);
    expect(
      attempts.filter((result) => result.status === "rejected"),
    ).toHaveLength(5);
    await expect(
      createPendingUpload("another-session", ownerActor),
    ).rejects.toBeInstanceOf(UploadBudgetExceeded);
    const another = await createTestSession("admin");
    expect(
      await createPendingUpload("another-account", another),
    ).toHaveProperty("uploadId");
  });

  it("keeps an existing ten-use window, permits fifty additional reservations and rolls back the 61st", async () => {
    vi.stubEnv("UPLOAD_QUOTA_ENABLED", "true");
    const resetAt = new Date(Date.now() + 60_000);
    const key = budgetKey("upload:account", ownerActor.accountId);
    await db.insert(requestBudgets).values([
      { key, count: 10, resetAt },
      { key: "upload:global", count: 10, resetAt },
    ]);
    for (let batch = 0; batch < 5; batch++)
      for (let index = 0; index < 10; index++)
        await createPendingUpload(`session-${batch}-${index}`, ownerActor);
    const before = await db.select().from(requestBudgets);
    expect(before.map((row) => row.count)).toEqual([60, 60]);
    expect(
      before.every((row) => row.resetAt.getTime() === resetAt.getTime()),
    ).toBe(true);
    await expect(
      createPendingUpload("new-login", ownerActor),
    ).rejects.toBeInstanceOf(UploadBudgetExceeded);
    expect(await db.select().from(requestBudgets)).toEqual(before);
    expect(await db.select().from(pendingUploads)).toHaveLength(50);
  });

  it("permits the 200th global reservation and rolls back the account debit on the next", async () => {
    vi.stubEnv("UPLOAD_QUOTA_ENABLED", "true");
    const resetAt = new Date(Date.now() + 60_000);
    await db
      .insert(requestBudgets)
      .values({ key: "upload:global", count: 199, resetAt });
    await createPendingUpload("200th", ownerActor);
    const before = await db
      .select()
      .from(requestBudgets)
      .orderBy(requestBudgets.key);
    expect(before.map((row) => row.count)).toEqual([1, 200]);
    await expect(
      createPendingUpload("201st", ownerActor),
    ).rejects.toBeInstanceOf(UploadBudgetExceeded);
    expect(
      await db.select().from(requestBudgets).orderBy(requestBudgets.key),
    ).toEqual(before);
    expect(await db.select().from(pendingUploads)).toHaveLength(1);
  });

  it("bounds total reservations even when a user creates fresh sessions", async () => {
    vi.stubEnv("UPLOAD_QUOTA_ENABLED", "true");
    for (let i = 0; i < 5; i++) {
      const actor = await createTestSession("admin");
      for (let j = 0; j < 40; j++)
        await createPendingUpload(`session-${i}-${j}`, actor);
    }
    await expect(
      createPendingUpload("session-201", ownerActor),
    ).rejects.toBeInstanceOf(UploadBudgetExceeded);
  });
});
