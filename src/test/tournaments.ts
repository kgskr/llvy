import { eq } from "drizzle-orm";
import { db } from "@/db";
import {
  members,
  replayStoragePolicy,
  riotAccounts,
  tournamentTeams,
} from "@/db/schema";
import type { Actor } from "@/lib/auth";
import { POSITIONS } from "@/lib/tournament-input";
import { saveTournament, saveTournamentTeam } from "@/lib/tournament-mutations";
import {
  createPendingUpload,
  claimPendingUpload,
} from "@/lib/pending-upload-store";
import { ingestTournamentReplay } from "@/lib/tournament-ingest";
import type { TournamentReplayContext } from "@/lib/tournament-replay-input";
import { replayBytes } from "@/test/replay";

export async function tournamentFixture() {
  await db
    .update(replayStoragePolicy)
    .set({ paused: false, tournamentEnabled: true });
  const tournamentId = await saveTournament(null, {
    name: "검증 대회",
    startsOn: "2026-10-01",
    endsOn: null,
    status: "ongoing",
  });
  const players = await db
    .insert(members)
    .values(Array.from({ length: 10 }, (_, i) => ({ name: `선수 ${i + 1}` })))
    .returning();
  const teams = [];
  for (let side = 0; side < 2; side++) {
    const id = await saveTournamentTeam(tournamentId, null, null, {
      name: side ? "레드 팀" : "블루 팀",
      captainPosition: "TOP",
      players: POSITIONS.map((position, i) => ({
        position,
        memberId: players[side * 5 + i].id,
        comment: "",
      })),
    });
    teams.push(
      (
        await db
          .select()
          .from(tournamentTeams)
          .where(eq(tournamentTeams.id, id))
      )[0],
    );
  }
  const context: TournamentReplayContext = {
    tournamentId,
    kind: "official",
    playedAt: "2026-10-15",
    blue: {
      kind: "registered",
      teamId: teams[0].id,
      rosterId: teams[0].currentRosterId,
    },
    red: {
      kind: "registered",
      teamId: teams[1].id,
      rosterId: teams[1].currentRosterId,
    },
  };
  return { tournamentId, context, players, teams };
}
export async function tournamentReservation(
  actor: Actor,
  context: TournamentReplayContext,
) {
  const pending = await createPendingUpload(
    "fixture",
    actor,
    "fixture.rofl",
    context,
  );
  const blobUrl = `https://test.public.blob.vercel-storage.com/${pending.pathname}`;
  if (!(await claimPendingUpload(pending.uploadId, blobUrl)))
    throw new Error("Fixture claim failed");
  return { ...pending, blobUrl };
}
export async function submitTournamentFixture(
  actor: Actor,
  context: TournamentReplayContext,
  bytes = replayBytes(),
) {
  const pending = await tournamentReservation(actor, context);
  const result = await ingestTournamentReplay({
    ...pending,
    actor,
    context,
    bytes,
    originalFilename: "fixture.rofl",
    lastModified: new Date("2026-10-15T12:00:00Z").getTime(),
  });
  return { ...result, ...pending };
}
export async function linkTournamentFixture(players: { id: string }[]) {
  for (let i = 0; i < players.length; i++)
    await db
      .update(riotAccounts)
      .set({ memberId: players[i].id })
      .where(eq(riotAccounts.puuid, `puuid-${i + 1}`));
}
