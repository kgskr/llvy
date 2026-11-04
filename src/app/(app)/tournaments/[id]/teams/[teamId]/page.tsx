import Link from "next/link";
import { notFound } from "next/navigation";
import { assertSession } from "@/lib/session";
import { canManage } from "@/lib/capabilities";
import { getTournament, getTournamentTeam } from "@/lib/tournaments";
import { getMembersReadModel } from "@/lib/read-model";
import { ArchiveForm, TeamForm } from "../../../forms";
import { RosterTable, TournamentPagination } from "../../../components";
import { TournamentFeedbackProvider } from "../../../form-feedback";
export const dynamic = "force-dynamic";
export default async function TeamPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; teamId: string }>;
  searchParams: Promise<{ roster?: string; page?: string }>;
}) {
  const { id, teamId } = await params;
  const query = await searchParams;
  const actor = await assertSession();
  const [tournament, team] = await Promise.all([
    getTournament(id),
    getTournamentTeam(id, teamId, query.roster, query.page),
  ]);
  if (!tournament || !team) notFound();
  const manage = canManage(actor.role);
  const editable =
    manage &&
    !tournament.archivedAt &&
    !team.archivedAt &&
    team.rosterId === team.currentRosterId;
  const options = editable
    ? (await getMembersReadModel()).members.map((m) => ({
        id: m.id,
        name: m.name,
        searchText: `${m.name} ${m.accounts.map((a) => `${a.gameName}#${a.tagLine ?? ""}`).join(" ")}`,
      }))
    : [];
  const href = `/tournaments/${id}/teams/${teamId}`;
  return (
    <div className="stack">
      <Link href={`/tournaments/${id}`}>{tournament.name}</Link>
      <h1>
        {team.name}
        {team.archivedAt && " (보관됨)"}
      </h1>
      <section className="card stack">
        <h2>명단 버전 {team.version}</h2>
        <RosterTable
          players={team.players}
          captainPosition={team.captainPosition}
        />
      </section>
      <section className="card stack">
        <h2>명단 이력</h2>
        <Link href={href}>현재 명단</Link>
        <ul>
          {team.versions.map((v) => (
            <li key={v.id}>
              <Link href={`${href}?roster=${v.id}`}>버전 {v.version}</Link>
            </li>
          ))}
        </ul>
        <TournamentPagination
          page={team.page}
          pageCount={team.pageCount}
          href={`${href}?roster=${team.rosterId}`}
        />
      </section>
      {manage && (
        <TournamentFeedbackProvider>
          {editable && (
            <section className="card stack">
              <h2>팀·명단 수정</h2>
              <TeamForm
                key={team.revision}
                tournamentId={id}
                options={options}
                initial={team}
              />
            </section>
          )}
        </TournamentFeedbackProvider>
      )}
      {manage && !tournament.archivedAt && (
        <ArchiveForm
          tournamentId={id}
          teamId={teamId}
          archived={Boolean(team.archivedAt)}
        />
      )}
    </div>
  );
}
