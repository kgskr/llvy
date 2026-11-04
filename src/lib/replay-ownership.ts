import "server-only";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { games, tournamentGames, replayRegistry } from "@/db/schema";
import type { DbTransaction } from "@/lib/audit";
type Reader = Pick<DbTransaction, "select">;
export class ReplayContextConflict extends Error {
  constructor() {
    super("이 리플레이는 다른 경기 분류에 이미 등록되어 있습니다.");
  }
}
export async function replayOwnerByHash(hash: string, reader: Reader = db) {
  const [registry] = await reader
    .select()
    .from(replayRegistry)
    .where(eq(replayRegistry.fileHash, hash));
  if (!registry) return null;
  if (registry.inhouseGameId) {
    const [game] = await reader
      .select()
      .from(games)
      .where(eq(games.id, registry.inhouseGameId));
    return game ? { domain: "inhouse" as const, game } : null;
  }
  const [game] = await reader
    .select()
    .from(tournamentGames)
    .where(eq(tournamentGames.id, registry.tournamentGameId!));
  return game ? { domain: "tournament" as const, game } : null;
}
export async function replayOwnerByBlob(blobUrl: string, reader: Reader = db) {
  const inhouse = await reader
    .select({
      id: games.id,
      originalFilename: games.originalFilename,
      fileHash: games.fileHash,
      domain: sql<"inhouse">`'inhouse'`,
      tournamentId: sql<string | null>`null`,
    })
    .from(games)
    .where(eq(games.blobUrl, blobUrl))
    .limit(1);
  if (inhouse[0]) return inhouse[0];
  const tournament = await reader
    .select({
      id: tournamentGames.id,
      originalFilename: tournamentGames.originalFilename,
      fileHash: tournamentGames.fileHash,
      domain: sql<"tournament">`'tournament'`,
      tournamentId: tournamentGames.tournamentId,
    })
    .from(tournamentGames)
    .where(eq(tournamentGames.blobUrl, blobUrl))
    .limit(1);
  return tournament[0] ?? null;
}
