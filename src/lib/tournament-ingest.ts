import "server-only";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import {
  members,
  pendingUploads,
  riotAccounts,
  tournamentGameParticipants,
  tournamentGames,
} from "@/db/schema";
import { appendAudit, type DbTransaction } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { lockUploadAuthority } from "@/lib/authority";
import { bumpCacheRevisions, type CacheScope } from "@/lib/cache-revisions";
import { invalidateQueryCache } from "@/lib/query-cache";
import {
  compareParticipantIdentity,
  findOrCreateAccount,
  postgresErrorCode,
  resolvePlayedAt,
  retryRolledBackTransaction,
  type IngestResult,
} from "@/lib/ingest";
import {
  assertGameVersionBudget,
  assertWithinIngestBudget,
} from "@/lib/ingest-budget";
import { MAX_REPLAY_FILENAME_BYTES } from "@/lib/limits";
import {
  assertReplayTextBudget,
  parseRofl,
  RoflParseError,
} from "@/lib/rofl/parser";
import {
  lockReplayContext,
  lockTournamentUpload,
} from "@/lib/tournament-replay-context";
import type { TournamentReplayContext } from "@/lib/tournament-replay-input";
import {
  replayOwnerByHash,
  ReplayContextConflict,
} from "@/lib/replay-ownership";

type Input = {
  bytes: Uint8Array;
  blobUrl: string;
  originalFilename: string | null;
  lastModified: number | null;
  actor: Actor;
  uploadId: string;
  context: TournamentReplayContext;
};
function sameContext(
  game: typeof tournamentGames.$inferSelect,
  context: TournamentReplayContext,
) {
  return (
    game.tournamentId === context.tournamentId &&
    game.kind === context.kind &&
    game.blueKind === context.blue.kind &&
    game.redKind === context.red.kind &&
    game.blueTeamId === context.blue.teamId &&
    game.redTeamId === context.red.teamId
  );
}
async function finalize(
  tx: DbTransaction,
  input: Input,
  result: IngestResult,
  fileHash: string,
) {
  await tx
    .update(pendingUploads)
    .set({ state: "processed", tournamentResult: result })
    .where(eq(pendingUploads.id, input.uploadId));
  await appendAudit(tx, input.actor, {
    action: "replay.processed",
    targetType: "upload",
    targetId: input.uploadId,
    requestId: input.uploadId,
    result: result.duplicate ? "duplicate" : "success",
    after: {
      ...result,
      gameDomain: "tournament",
      tournamentId: input.context.tournamentId,
      originalFilename: input.originalFilename,
      fileHash,
      channel: "browser",
    },
  });
}
export async function ingestTournamentReplay(
  input: Input,
): Promise<IngestResult> {
  assertReplayTextBudget(
    input.originalFilename,
    "filename",
    MAX_REPLAY_FILENAME_BYTES,
  );
  const fileHash = createHash("sha256").update(input.bytes).digest("hex");
  async function duplicate() {
    return db.transaction(async (tx) => {
      await lockUploadAuthority(tx, input.actor);
      await lockTournamentUpload(
        tx,
        input.uploadId,
        input.actor,
        input.context,
      );
      await lockReplayContext(tx, input.context);
      const owner = await replayOwnerByHash(fileHash, tx);
      if (!owner) return null;
      if (
        owner.domain !== "tournament" ||
        !sameContext(owner.game, input.context)
      )
        throw new ReplayContextConflict();
      const result = { gameId: owner.game.id, duplicate: true };
      await finalize(tx, input, result, fileHash);
      return result;
    });
  }
  const found = await duplicate();
  if (found) return found;
  const parsed = parseRofl(input.bytes);
  assertWithinIngestBudget(parsed.participants);
  assertGameVersionBudget(parsed.gameVersion);
  if (
    parsed.participants.length !== 10 ||
    parsed.participants.filter((p) => p.team === 100).length !== 5 ||
    parsed.participants.filter((p) => p.team === 200).length !== 5
  )
    throw new RoflParseError(
      "대회와 스크림은 블루·레드 각 5명이 있는 리플레이만 지원합니다.",
    );
  const dates = resolvePlayedAt(input.lastModified);
  const participants = [...parsed.participants].sort(
    compareParticipantIdentity,
  );
  try {
    const result = await retryRolledBackTransaction(() =>
      db.transaction(async (tx) => {
        await lockUploadAuthority(tx, input.actor);
        await lockTournamentUpload(
          tx,
          input.uploadId,
          input.actor,
          input.context,
        );
        const { context, blueName, redName } = await lockReplayContext(
          tx,
          input.context,
        );
        const [game] = await tx
          .insert(tournamentGames)
          .values({
            tournamentId: context.tournamentId,
            kind: context.kind,
            fileHash,
            blobUrl: input.blobUrl,
            originalFilename: input.originalFilename,
            originalPlayedAt: dates.playedAt,
            originalPlayedAtSource: dates.playedAtSource,
            playedAt: context.playedAt,
            submittedBy: input.actor.accountId,
            reviewState:
              context.kind === "official" ? "pending_review" : "confirmed",
            durationMs: parsed.durationMs,
            gameVersion: parsed.gameVersion,
            winningTeam: parsed.winningTeam,
            blueKind: context.blue.kind,
            blueTeamId: context.blue.teamId,
            blueRosterId: context.blue.rosterId,
            blueName,
            redKind: context.red.kind,
            redTeamId: context.red.teamId,
            redRosterId: context.red.rosterId,
            redName,
          })
          .returning({ id: tournamentGames.id });
        const changes = new Set<CacheScope>([
          "tournaments",
          "riot-eligibility",
        ]);
        const rows: (typeof tournamentGameParticipants.$inferInsert)[] = [];
        const seen = new Set<string>();
        for (const p of participants) {
          const accountId = await findOrCreateAccount(
            tx,
            p,
            dates.nameObservedAt,
            changes,
          );
          if (seen.has(accountId))
            throw new RoflParseError("같은 계정이 여러 출전자에 대응합니다.");
          seen.add(accountId);
          const [identity] = await tx
            .select({
              memberId: riotAccounts.memberId,
              memberName: members.name,
            })
            .from(riotAccounts)
            .leftJoin(members, eq(members.id, riotAccounts.memberId))
            .where(eq(riotAccounts.id, accountId));
          rows.push({
            gameId: game.id,
            riotAccountId: accountId,
            team: p.team!,
            accountNameSnapshot: p.riotTagLine
              ? `${p.riotGameName}#${p.riotTagLine}`
              : p.riotGameName,
            ingestedIdentity: {
              memberId: identity.memberId,
              memberName: identity.memberName,
            },
            position: p.position,
            champion: p.champion,
            win: p.win,
            kills: p.kills,
            deaths: p.deaths,
            assists: p.assists,
            goldEarned: p.goldEarned,
            rawStats: p.raw,
          });
        }
        await tx.insert(tournamentGameParticipants).values(rows);
        const result = { gameId: game.id, duplicate: false };
        await finalize(tx, input, result, fileHash);
        await bumpCacheRevisions(tx, changes);
        return result;
      }),
    );
    await invalidateQueryCache();
    return result;
  } catch (error) {
    if (postgresErrorCode(error) === "23505") {
      const existing = await duplicate();
      if (existing) return existing;
    }
    throw error;
  }
}
