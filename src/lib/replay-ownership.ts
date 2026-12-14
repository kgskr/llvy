import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { games } from "@/db/schema";
import type { DbTransaction } from "@/lib/audit";

export async function replayOwnerByBlob(
  blobUrl: string,
  reader: Pick<DbTransaction, "select"> = db,
) {
  const [game] = await reader
    .select({
      id: games.id,
      originalFilename: games.originalFilename,
      fileHash: games.fileHash,
    })
    .from(games)
    .where(eq(games.blobUrl, blobUrl))
    .limit(1);
  return game ?? null;
}
