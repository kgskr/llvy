import Link from "next/link";
import { notFound } from "next/navigation";
import { assertReadAdmin } from "@/lib/session";
import { getTournament } from "@/lib/tournaments";
import { getMembersReadModel } from "@/lib/read-model";
import { TeamForm } from "../../../forms";
export const dynamic = "force-dynamic";
export default async function NewTeamPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await assertReadAdmin();
  const { id } = await params;
  const tournament = await getTournament(id);
  if (!tournament) notFound();
  const { members } = await getMembersReadModel();
  return (
    <div className="stack">
      <Link href={`/tournaments/${id}`}>{tournament.name}</Link>
      <h1>5인 팀 등록</h1>
      {tournament.archivedAt ? (
        <p>보관된 대회를 먼저 복원하세요.</p>
      ) : (
        <section className="card">
          <TeamForm
            tournamentId={id}
            options={members.map((m) => ({
              id: m.id,
              name: m.name,
              searchText: `${m.name} ${m.accounts.map((a) => `${a.gameName}#${a.tagLine ?? ""}`).join(" ")}`,
            }))}
          />
        </section>
      )}
    </div>
  );
}
