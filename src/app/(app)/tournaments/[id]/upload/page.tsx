import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { replayStoragePolicy } from "@/db/schema";
import { assertUploader } from "@/lib/session";
import { getTournament, getTournamentReplayOptions } from "@/lib/tournaments";
import { formatKoreaDateInput } from "@/lib/game-date";
import { TournamentReplayUpload } from "../../replay-upload";
export const dynamic = "force-dynamic";
export default async function TournamentUploadPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await assertUploader();
  const { id } = await params;
  const tournament = await getTournament(id);
  if (!tournament) notFound();
  const [policy] = await db
    .select()
    .from(replayStoragePolicy)
    .where(eq(replayStoragePolicy.id, "replays"));
  const available =
    policy?.tournamentEnabled &&
    !policy.paused &&
    !tournament.archivedAt &&
    tournament.status !== "cancelled";
  return (
    <div className="stack">
      <Link href={`/tournaments/${id}`}>{tournament.name}</Link>
      {available ? (
        <TournamentReplayUpload
          tournamentId={id}
          date={formatKoreaDateInput(new Date())}
          teams={await getTournamentReplayOptions(id)}
        />
      ) : (
        <p className="card">현재 이 대회에 리플레이를 등록할 수 없습니다.</p>
      )}
    </div>
  );
}
