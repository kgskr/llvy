import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs } from "@/db/schema";
import type { DbTransaction } from "./audit";

export async function registeredReplay(
  accountId: string,
  gameId: string,
  reader: DbTransaction | typeof db = db,
) {
  const [event] = await reader
    .select({ id: auditLogs.id })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.actorAccountId, accountId),
        eq(auditLogs.action, "replay.processed"),
        eq(auditLogs.targetType, "upload"),
        eq(auditLogs.result, "success"),
        sql`${auditLogs.after}->>'gameId' = ${gameId}`,
      ),
    )
    .limit(1);
  return Boolean(event);
}
