import { postgresErrorCode } from "@/lib/postgres-error";
import "server-only";
import { bumpCacheRevisions, type CacheScope } from "@/lib/cache-revisions";
import { invalidateQueryCache } from "@/lib/query-cache";

import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

import { and, eq, isNull, sql } from "drizzle-orm";

import { db } from "@/db";
import type { Actor } from "@/lib/auth";
import { lockUploadAuthority } from "@/lib/authority";
import { appendAudit, type DbTransaction } from "@/lib/audit";
import { gameParticipants, games, riotAccounts } from "@/db/schema";
import {
  replayOwnerByHash,
  ReplayContextConflict,
} from "@/lib/replay-ownership";
import {
  assertGameVersionBudget,
  assertWithinIngestBudget,
} from "@/lib/ingest-budget";
import { formatKoreaDateInput } from "@/lib/game-date";
import { MAX_REPLAY_FILENAME_BYTES } from "@/lib/limits";
import {
  assertReplayTextBudget,
  parseRofl,
  RoflParseError,
  type ParsedParticipant,
} from "@/lib/rofl/parser";

export type IngestResult = {
  gameId: string;
  duplicate: boolean;
};

// Earliest plausible play date (League of Legends launched in 2009).
const MIN_PLAYED_AT = Date.UTC(2009, 0, 1);
const MAX_TRANSACTION_ATTEMPTS = 3;

export function resolvePlayedAt(lastModified: number | null | undefined): {
  playedAt: string;
  playedAtSource: "file_mtime" | "upload";
  nameObservedAt: Date | null;
} {
  if (
    typeof lastModified === "number" &&
    Number.isFinite(lastModified) &&
    lastModified > MIN_PLAYED_AT &&
    lastModified <= Date.now() + 24 * 60 * 60 * 1000
  ) {
    return {
      playedAt: formatKoreaDateInput(new Date(lastModified)),
      playedAtSource: "file_mtime",
      nameObservedAt: new Date(lastModified),
    };
  }
  return {
    playedAt: formatKoreaDateInput(new Date()),
    playedAtSource: "upload",
    nameObservedAt: null,
  };
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Parse a .rofl and persist it as one game plus its participants. Idempotent on
 * the file content hash: a replay already stored returns the existing game with
 * `duplicate: true` and writes nothing new.
 */
export async function ingestReplay(input: {
  bytes: Uint8Array;
  blobUrl: string;
  originalFilename: string | null;
  lastModified: number | null;
  /** HTTP callers always supply a verified actor; omitted only by internal fixture ingestion. */
  actor?: Actor;
  uploadId?: string;
  desktop?: {
    lock: (tx: DbTransaction) => Promise<void>;
    finalize: (
      tx: DbTransaction,
      result: IngestResult,
      serverSha256: string,
    ) => Promise<void>;
  };
}): Promise<IngestResult> {
  assertReplayTextBudget(
    input.originalFilename,
    "filename",
    MAX_REPLAY_FILENAME_BYTES,
  );
  if (input.actor && "deviceSessionId" in input.actor && !input.desktop)
    throw new Error("Desktop ingestion requires a transaction finalizer");
  const authorize = async (tx: DbTransaction) => {
    if (input.desktop) await input.desktop.lock(tx);
    else if (input.actor) await lockUploadAuthority(tx, input.actor);
  };
  const fileHash = sha256Hex(input.bytes);

  const owner = await replayOwnerByHash(fileHash);
  if (owner?.domain === "tournament") throw new ReplayContextConflict();

  const existing = await db
    .select({ id: games.id })
    .from(games)
    .where(eq(games.fileHash, fileHash))
    .limit(1);
  if (existing.length > 0) {
    if (input.actor)
      await db.transaction(async (tx) => {
        await authorize(tx);
        if (!input.desktop)
          await auditResult(
            tx,
            input.actor!,
            input.uploadId,
            existing[0].id,
            true,
            input.originalFilename,
            fileHash,
          );
        await input.desktop?.finalize(
          tx,
          { gameId: existing[0].id, duplicate: true },
          fileHash,
        );
      });
    return { gameId: existing[0].id, duplicate: true };
  }

  // Throws RoflParseError for unsupported/corrupt files (caught by the caller).
  const parsed = parseRofl(input.bytes);
  // Budgets are enforced by the parser; re-validate the DB work they imply
  // (participant rows, account upserts, JSONB size) BEFORE opening the
  // transaction so an over-budget replay performs no writes at all.
  assertWithinIngestBudget(parsed.participants);
  assertGameVersionBudget(parsed.gameVersion);
  const { playedAt, playedAtSource, nameObservedAt } = resolvePlayedAt(
    input.lastModified,
  );
  // Upserts hold account row locks until commit. Use the same identity order
  // across replays even when teams, positions, or display names have changed.
  const participants = [...parsed.participants].sort(
    compareParticipantIdentity,
  );

  const result = await retryRolledBackTransaction(() =>
    db.transaction(async (tx) => {
      await authorize(tx);
      const inserted = await tx
        .insert(games)
        .values({
          fileHash,
          blobUrl: input.blobUrl,
          originalFilename: input.originalFilename,
          playedAt,
          playedAtSource,
          durationMs: parsed.durationMs,
          gameVersion: parsed.gameVersion,
          winningTeam: parsed.winningTeam,
          // Already reduced to a bounded scalar allowlist by the parser (the
          // per-player stats are stored normalized in game_participants).
          rawMetadata: parsed.rawMetadata,
        })
        .onConflictDoNothing({ target: games.fileHash })
        .returning({ id: games.id });

      // Lost a race with a concurrent upload of the same replay: nothing else has
      // been written, so just return the winner's game id.
      if (inserted.length === 0) {
        const row = await tx
          .select({ id: games.id })
          .from(games)
          .where(eq(games.fileHash, fileHash))
          .limit(1);
        if (input.actor && !input.desktop)
          await auditResult(
            tx,
            input.actor,
            input.uploadId,
            row[0].id,
            true,
            input.originalFilename,
            fileHash,
          );
        await input.desktop?.finalize(
          tx,
          { gameId: row[0].id, duplicate: true },
          fileHash,
        );
        return { gameId: row[0].id, duplicate: true };
      }

      const gameId = inserted[0].id;
      const changes = new Set<CacheScope>([
        "game-list",
        `game:${gameId}`,
        "history",
        "riot-eligibility",
      ]);

      // Resolve accounts sequentially on the transaction connection. Repeated
      // identities indicate a corrupt replay; never silently drop participants.
      const seen = new Set<string>();
      const participantRows: (typeof gameParticipants.$inferInsert)[] = [];
      for (const p of participants) {
        const accountId = await findOrCreateAccount(
          tx,
          p,
          nameObservedAt,
          changes,
        );
        if (seen.has(accountId)) {
          throw new RoflParseError(
            "Unsupported replay: multiple participants resolve to the same Riot account.",
          );
        }
        seen.add(accountId);
        participantRows.push({
          gameId,
          riotAccountId: accountId,
          team: p.team,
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

      await tx.insert(gameParticipants).values(participantRows);
      if (input.actor && !input.desktop)
        await auditResult(
          tx,
          input.actor,
          input.uploadId,
          gameId,
          false,
          input.originalFilename,
          fileHash,
        );

      await bumpCacheRevisions(tx, changes);
      await input.desktop?.finalize(tx, { gameId, duplicate: false }, fileHash);
      return { gameId, duplicate: false };
    }),
  ).catch(async (error: unknown) => {
    // Only a confirmed uniqueness rollback can be translated; an unknown
    // COMMIT outcome must still preserve the object for reconciliation.
    if (
      postgresErrorCode(error) === "23505" &&
      (await replayOwnerByHash(fileHash))?.domain === "tournament"
    )
      throw new ReplayContextConflict();
    throw error;
  });
  if (!result.duplicate) await invalidateQueryCache();
  return result;
}

function auditResult(
  tx: DbTransaction,
  actor: Actor,
  uploadId: string | undefined,
  gameId: string,
  duplicate: boolean,
  originalFilename: string | null,
  fileHash: string,
) {
  return appendAudit(tx, actor, {
    action: "replay.processed",
    targetType: "upload",
    targetId: uploadId ?? gameId,
    requestId: uploadId,
    result: duplicate ? "duplicate" : "success",
    after: { gameId, originalFilename, fileHash, channel: "browser" },
  });
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function participantIdentityKey(participant: ParsedParticipant): string {
  return JSON.stringify(
    participant.puuid
      ? ["puuid", participant.puuid]
      : ["riot-id", participant.riotGameName, participant.riotTagLine],
  );
}

/** All replay destinations must acquire account locks in this binary order. */
export function compareParticipantIdentity(
  left: ParsedParticipant,
  right: ParsedParticipant,
): number {
  const leftKey = participantIdentityKey(left);
  const rightKey = participantIdentityKey(right);
  return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
}

export { postgresErrorCode } from "@/lib/postgres-error";

/** Mixed legacy/PUUID identities can still acquire conflicting locks. Retry
 * only PostgreSQL errors that guarantee rollback, never a lost COMMIT reply. */
export async function retryRolledBackTransaction<T>(
  work: () => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      const code = postgresErrorCode(error);
      if (
        attempt >= MAX_TRANSACTION_ATTEMPTS ||
        (code !== "40P01" && code !== "40001")
      ) {
        throw error;
      }
      await delay(25 * attempt + Math.floor(Math.random() * 25));
    }
  }
}

function isUniqueConflict(error: unknown): boolean {
  return postgresErrorCode(error) === "23505";
}

/**
 * Resolve a participant's Riot account, creating an unlinked (member_id = NULL)
 * one on first sighting. Identity is the stable `puuid` when present, so a
 * renamed player keeps one account (and its member link); pre-Riot-ID replays
 * without a puuid fall back to (game_name, tag_line).
 */
export async function findOrCreateAccount(
  tx: Tx,
  p: ParsedParticipant,
  nameObservedAt: Date | null,
  changes: Set<CacheScope>,
): Promise<string> {
  const sameName = and(
    eq(riotAccounts.gameName, p.riotGameName),
    eq(riotAccounts.tagLine, p.riotTagLine),
  );

  if (p.puuid) {
    const known = await tx
      .select({
        id: riotAccounts.id,
        gameName: riotAccounts.gameName,
        tagLine: riotAccounts.tagLine,
      })
      .from(riotAccounts)
      .where(eq(riotAccounts.puuid, p.puuid))
      .limit(1)
      .for("update");
    if (known.length === 0) {
      const namesakes = await tx
        .select({ puuid: riotAccounts.puuid, memberId: riotAccounts.memberId })
        .from(riotAccounts)
        .where(sameName)
        .limit(2);
      // An older replay may already have established this Riot ID and its
      // member link without a PUUID. Upgrade that row instead of splitting the
      // member's history across two accounts. A savepoint isolates a concurrent
      // PUUID insertion; the ordinary upsert below then resolves the winner.
      try {
        // A reused Riot ID with multiple known identities is ambiguous. Only
        // promote a lone legacy account, never merge those histories by name.
        if (
          namesakes.length === 1 &&
          namesakes[0].puuid === null &&
          namesakes[0].memberId === null
        ) {
          const promoted = await tx.transaction(async (savepoint) =>
            savepoint
              .update(riotAccounts)
              .set({
                puuid: p.puuid,
                nameObservedAt: sql`greatest(${riotAccounts.nameObservedAt}, ${nameObservedAt})`,
              })
              .where(
                and(
                  sameName,
                  isNull(riotAccounts.puuid),
                  isNull(riotAccounts.memberId),
                ),
              )
              .returning({ id: riotAccounts.id }),
          );
          if (promoted.length > 0) return promoted[0].id;
        }
      } catch (error) {
        if (!isUniqueConflict(error)) throw error;
      }
    }
    // A conditional value update always returns the identity, even for stale
    // observations. Compare under the upsert row lock, not a prior SELECT.
    const latest = sql`(${riotAccounts.nameObservedAt} is null or excluded.name_observed_at >= ${riotAccounts.nameObservedAt})`;
    const rows = await tx
      .insert(riotAccounts)
      .values({
        gameName: p.riotGameName,
        tagLine: p.riotTagLine,
        puuid: p.puuid,
        nameObservedAt,
      })
      .onConflictDoUpdate({
        target: riotAccounts.puuid,
        targetWhere: sql`${riotAccounts.puuid} is not null`,
        set: {
          gameName: sql`case when ${latest} then excluded.game_name else ${riotAccounts.gameName} end`,
          tagLine: sql`case when ${latest} then excluded.tag_line else ${riotAccounts.tagLine} end`,
          nameObservedAt: sql`greatest(${riotAccounts.nameObservedAt}, excluded.name_observed_at)`,
        },
      })
      .returning({
        id: riotAccounts.id,
        gameName: riotAccounts.gameName,
        tagLine: riotAccounts.tagLine,
      });
    if (
      !known[0] ||
      known[0].gameName !== rows[0].gameName ||
      known[0].tagLine !== rows[0].tagLine
    )
      changes.add("accounts");
    return rows[0].id;
  }

  // PUUID-less replays can still resolve an unambiguous existing account.
  // Multiple stable identities can reuse a display name; do not guess then.
  const candidates = await tx
    .select({ id: riotAccounts.id })
    .from(riotAccounts)
    .where(sameName)
    .limit(2);
  if (candidates.length === 1) {
    await tx
      .update(riotAccounts)
      .set({
        nameObservedAt: sql`greatest(${riotAccounts.nameObservedAt}, ${nameObservedAt})`,
      })
      .where(eq(riotAccounts.id, candidates[0].id));
    return candidates[0].id;
  }

  // Keep identity resolution atomic. A generated primary key lets RETURNING
  // distinguish a new row from a timestamp-only conflict without another read.
  const proposedId = randomUUID();
  const rows = await tx
    .insert(riotAccounts)
    .values({
      id: proposedId,
      gameName: p.riotGameName,
      tagLine: p.riotTagLine,
      puuid: null,
      nameObservedAt,
    })
    .onConflictDoUpdate({
      target: [riotAccounts.gameName, riotAccounts.tagLine],
      targetWhere: sql`${riotAccounts.puuid} is null`,
      set: {
        nameObservedAt: sql`greatest(${riotAccounts.nameObservedAt}, excluded.name_observed_at)`,
      },
    })
    .returning({ id: riotAccounts.id });
  if (rows[0].id === proposedId) changes.add("accounts");
  return rows[0].id;
}
