import "server-only";
import { eq } from "drizzle-orm";
import { replayStoragePolicy } from "@/db/schema";
import type { DbTransaction } from "@/lib/audit";
import { postgresErrorCode } from "@/lib/postgres-error";

export class ReplaySubmissionUnavailable extends Error {
  constructor() {
    super("리플레이 등록을 준비 중입니다. 잠시 후 다시 시도하세요.");
  }
}

export function isReplaySubmissionUnavailable(error: unknown) {
  return (
    error instanceof ReplaySubmissionUnavailable ||
    postgresErrorCode(error) === "55000"
  );
}

export async function lockReplayPolicy(tx: DbTransaction, tournament = false) {
  const [policy] = await tx
    .select()
    .from(replayStoragePolicy)
    .where(eq(replayStoragePolicy.id, "replays"))
    .for("share");
  if (!policy || policy.paused || (tournament && !policy.tournamentEnabled))
    throw new ReplaySubmissionUnavailable();
}
