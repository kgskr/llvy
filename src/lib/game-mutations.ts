import { withinBlobDeadline } from "./blob-deadline";
import "server-only";

import { eq, sql } from "drizzle-orm";
import { games } from "@/db/schema";
import { appendAudit, withActorTransaction } from "@/lib/audit";
import { del } from "@vercel/blob";
import { db } from "@/db";
import { lockUploadAuthority } from "./authority";
import { replayOwnerByBlob } from "./replay-ownership";
import { registeredReplay } from "./replay-attribution";
import { bumpCacheRevisions } from "./cache-revisions";
import { invalidateQueryCache } from "./query-cache";
import { getBlobStoreConfig } from "./blob-store";
import { replayPathname } from "./pending-upload";
import { assertAdmin, assertUploader, ForbiddenError } from "@/lib/session";
import { validateGameDateInput } from "@/lib/game-date";
import { validateGameComment } from "@/lib/game-comment";
import { isUuid } from "@/lib/validation";

export async function setGameExcluded(
  id: string,
  excluded: boolean,
): Promise<boolean> {
  if (typeof excluded !== "boolean") return false;
  return changeVisibility(id, excluded ? "exclude" : "restore");
}

export async function deleteGame(id: string, confirmed: boolean) {
  if (confirmed !== true) return false;
  return changeVisibility(id, "delete");
}

async function changeVisibility(
  id: string,
  operation: "exclude" | "restore" | "delete",
) {
  const actor =
    operation === "restore" ? await assertAdmin() : await assertUploader();
  if (!isUuid(id)) return false;
  const result = await db.transaction(async (tx) => {
    await lockUploadAuthority(tx, actor);
    const [before] = await tx
      .select({
        id: games.id,
        excludedAt: games.excludedAt,
        blobUrl: games.blobUrl,
      })
      .from(games)
      .where(eq(games.id, id))
      .for("update");
    if (!before) return false;
    if (
      actor.role === "uploader" &&
      !(await registeredReplay(actor.accountId, before.id, tx))
    )
      throw new ForbiddenError();
    const excluded = operation === "exclude";
    if (operation !== "delete" && Boolean(before.excludedAt) === excluded)
      return true;
    let excludedAt: Date | null = null;
    if (operation === "delete") {
      await tx.delete(games).where(eq(games.id, before.id));
      const shared = await replayOwnerByBlob(before.blobUrl, tx);
      if (shared) throw new Error("Shared replay path");
    } else {
      const [after] = await tx
        .update(games)
        .set({ excludedAt: excluded ? sql`now()` : null })
        .where(eq(games.id, before.id))
        .returning({ excludedAt: games.excludedAt });
      excludedAt = after.excludedAt;
    }
    await appendAudit(tx, actor, {
      action:
        operation === "delete"
          ? "game.deleted"
          : excluded
            ? "game.excluded"
            : "game.restored",
      targetType: "game",
      targetId: before.id,
      before: { excludedAt: before.excludedAt?.toISOString() ?? null },
      after:
        operation === "delete"
          ? undefined
          : { excludedAt: excludedAt?.toISOString() ?? null },
    });
    await bumpCacheRevisions(tx, [
      "game-list",
      `game:${before.id}`,
      "history",
      "riot-eligibility",
    ]);
    // Last fallible step before commit. A lost commit response can require retry.
    if (operation === "delete") await deleteReplayBlob(before.blobUrl);
    return true;
  });
  if (result) await invalidateQueryCache();
  return result;
}

async function deleteReplayBlob(url: string) {
  const store = getBlobStoreConfig();
  const uploadId = url.slice(
    store.origin.length + "/replays/".length,
    -".rofl".length,
  );
  if (
    !isUuid(uploadId) ||
    url !== store.origin + "/" + replayPathname(uploadId)
  )
    throw new Error("Invalid replay path");
  try {
    await withinBlobDeadline(5000, (abortSignal) =>
      del(url, { token: store.token, abortSignal }),
    );
  } catch {
    throw new Error("Replay Blob deletion could not be confirmed");
  }
}

export async function setGamePlayedAt(
  id: string,
  playedAt: string | null,
): Promise<boolean> {
  const actor = await assertAdmin();
  if (!isUuid(id) || (playedAt !== null && !validateGameDateInput(playedAt).ok))
    return false;
  return withActorTransaction(actor, async (tx, changes) => {
    const [before] = await tx
      .select({ playedAtOverride: games.playedAtOverride })
      .from(games)
      .where(eq(games.id, id))
      .for("update");
    if (!before) return false;
    if (before.playedAtOverride === playedAt) return true;
    changes.add("game-list");
    changes.add(`game:${id.toLowerCase()}`);
    changes.add("history");
    await tx
      .update(games)
      .set({ playedAtOverride: playedAt })
      .where(eq(games.id, id));
    await appendAudit(tx, actor, {
      action: playedAt ? "game.date_updated" : "game.date_restored",
      targetType: "game",
      targetId: id,
      before: {
        playedAtOverride: before.playedAtOverride,
      },
      after: { playedAtOverride: playedAt },
    });
    return true;
  });
}

export async function setGameComment(
  id: string,
  value: string,
): Promise<boolean> {
  const actor = await assertAdmin();
  const input = validateGameComment(value);
  if (!isUuid(id) || !input.ok) return false;
  return withActorTransaction(actor, async (tx, changes) => {
    const [before] = await tx
      .select({ comment: games.comment })
      .from(games)
      .where(eq(games.id, id))
      .for("update");
    if (!before) return false;
    if (before.comment === input.comment) return true;
    changes.add("game-list");
    changes.add(`game:${id.toLowerCase()}`);
    await tx
      .update(games)
      .set({ comment: input.comment })
      .where(eq(games.id, id));
    await appendAudit(tx, actor, {
      action: "game.comment_updated",
      targetType: "game",
      targetId: id,
      before,
      after: { comment: input.comment },
    });
    return true;
  });
}
