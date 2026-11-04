import "server-only";

import { and, eq, gt } from "drizzle-orm";

import { db } from "@/db";
import type { Actor } from "@/lib/auth";
import { appendAudit, auditFilename, withUploadTransaction } from "@/lib/audit";
import { auditLogs, pendingUploads, type PendingUpload } from "@/db/schema";
import { PENDING_UPLOAD_TTL_MS, UPLOAD_BUDGET } from "@/lib/limits";
import { generateNonce, hashNonce, replayPathname } from "@/lib/pending-upload";
import {
  budgetKey,
  consumeRequestBudgetsInTx,
  BudgetExceeded,
} from "@/lib/request-budget";
import type { TournamentReplayContext } from "@/lib/tournament-replay-input";
import { matchesUploadActor } from "@/lib/upload-actor";
import { lockReplayPolicy } from "@/lib/replay-policy";
import { lockReplayContext } from "@/lib/tournament-replay-context";

export type CreatedPendingUpload = {
  uploadId: string;
  /** Returned to the client exactly once; only its hash is stored. */
  nonce: string;
  pathname: string;
};

export class UploadBudgetExceeded extends Error {}

export async function createPendingUpload(
  _sessionToken: string,
  actor: Actor,
  originalFilename?: string,
  tournamentContext?: TournamentReplayContext,
): Promise<CreatedPendingUpload> {
  const uploadId = crypto.randomUUID();
  const nonce = generateNonce();
  const pathname = replayPathname(uploadId);
  await withUploadTransaction(actor, async (tx) => {
    if (tournamentContext) await lockReplayContext(tx, tournamentContext);
    else await lockReplayPolicy(tx);
    await consumeRequestBudgetsInTx(tx, [
      {
        key: budgetKey("upload:account", actor.accountId),
        limit: UPLOAD_BUDGET.perAccount,
        windowMs: UPLOAD_BUDGET.windowMs,
      },
      {
        key: "upload:global",
        limit: UPLOAD_BUDGET.global,
        windowMs: UPLOAD_BUDGET.windowMs,
      },
    ]);

    await tx.insert(pendingUploads).values({
      id: uploadId,
      nonceHash: hashNonce(nonce),
      pathname,
      tournamentContext: tournamentContext ?? null,
      actorRole: actor.role,
      actorAccountId: actor.accountId,
      actorDiscordUserId: actor.discordUserId,
      actorAdminGrantId: actor.adminGrantId,
      actorUploaderGrantId: actor.uploaderGrantId ?? null,
      actorName: actor.name,
      auditMetadata: { originalFilename: auditFilename(originalFilename) },
      expiresAt: new Date(Date.now() + PENDING_UPLOAD_TTL_MS),
    });
    await appendAudit(tx, actor, {
      action: "replay.reserved",
      targetType: "upload",
      targetId: uploadId,
      requestId: uploadId,
      after: {
        channel: "browser",
        originalFilename,
        ...(tournamentContext
          ? {
              gameDomain: "tournament",
              tournamentId: tournamentContext.tournamentId,
            }
          : {}),
      },
    });
  }).catch((error: unknown) => {
    if (error instanceof BudgetExceeded) throw new UploadBudgetExceeded();
    throw error;
  });
  return { uploadId, nonce, pathname };
}

export async function getPendingUpload(
  uploadId: string,
): Promise<PendingUpload | null> {
  const rows = await db
    .select()
    .from(pendingUploads)
    .where(eq(pendingUploads.id, uploadId))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  if (!row.auditMetadata) {
    const [reservation] = await db
      .select({ after: auditLogs.after })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "replay.reserved"),
          eq(auditLogs.requestId, uploadId),
        ),
      )
      .limit(1);
    const filename = (
      reservation?.after as { originalFilename?: unknown } | null
    )?.originalFilename;
    if (typeof filename === "string")
      row.auditMetadata = { originalFilename: auditFilename(filename) };
  }
  return row;
}

/**
 * Atomically move a binding pending → processing, recording the exact Blob URL
 * being processed. Returns false when another request already claimed or
 * consumed it (or it expired), so a binding can never be processed twice.
 */
export async function claimPendingUpload(
  uploadId: string,
  blobUrl: string,
): Promise<boolean> {
  const rows = await db
    .update(pendingUploads)
    .set({ state: "processing", blobUrl })
    .where(
      and(
        eq(pendingUploads.id, uploadId),
        eq(pendingUploads.state, "pending"),
        gt(pendingUploads.expiresAt, new Date()),
      ),
    )
    .returning({ id: pendingUploads.id });
  return rows.length > 0;
}

/** Terminal state; the binding is consumed either way. */
export async function finishPendingUpload(
  uploadId: string,
  state: "processed" | "failed",
): Promise<void> {
  await db
    .update(pendingUploads)
    .set({ state })
    .where(eq(pendingUploads.id, uploadId));
}

/** Only call after a policy rejection that guarantees no game committed. */
export async function releasePausedUpload(
  uploadId: string,
  nonce: string,
  blobUrl: string,
  actor: Actor,
) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(pendingUploads)
      .where(eq(pendingUploads.id, uploadId))
      .for("update");
    if (
      !row ||
      row.state !== "processing" ||
      row.blobUrl !== blobUrl ||
      row.nonceHash !== hashNonce(nonce) ||
      !matchesUploadActor(row, actor) ||
      row.tournamentResult
    )
      return false;
    await tx
      .update(pendingUploads)
      .set({ state: "pending", blobUrl: null })
      .where(eq(pendingUploads.id, uploadId));
    return true;
  });
}
