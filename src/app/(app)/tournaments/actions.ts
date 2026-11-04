"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  saveTournament,
  saveTournamentTeam,
  setTournamentArchived,
  setTournamentTeamArchived,
} from "@/lib/tournament-mutations";
import { POSITIONS, TournamentInputError } from "@/lib/tournament-input";
import { ForbiddenError, UnauthorizedError } from "@/lib/session";
export type TournamentActionState = {
  status: "success" | "error";
  message: string;
  href?: string;
} | null;
async function run(
  work: () => Promise<string | void>,
): Promise<TournamentActionState> {
  try {
    const href = await work();
    revalidatePath("/tournaments", "layout");
    return {
      status: "success",
      message: "저장했습니다.",
      ...(href ? { href } : {}),
    };
  } catch (error) {
    if (error instanceof TournamentInputError)
      return { status: "error", message: error.message };
    if (error instanceof ForbiddenError)
      return { status: "error", message: "관리자 권한이 필요합니다." };
    if (error instanceof UnauthorizedError)
      return { status: "error", message: "다시 로그인하세요." };
    console.error("Tournament mutation failed", error);
    return {
      status: "error",
      message: "저장하지 못했습니다. 새로고침한 뒤 다시 시도하세요.",
    };
  }
}
function field(form: FormData, name: string) {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}
export async function saveTournamentAction(
  _state: TournamentActionState,
  form: FormData,
) {
  return run(async () => {
    const id = await saveTournament(field(form, "id") || null, {
      name: form.get("name"),
      startsOn: form.get("startsOn"),
      endsOn: form.get("endsOn"),
      status: form.get("status"),
    });
    return `/tournaments/${id}`;
  });
}
export async function saveTeamAction(
  _state: TournamentActionState,
  form: FormData,
) {
  const result = await run(async () => {
    const tournamentId = field(form, "tournamentId");
    const id = await saveTournamentTeam(
      tournamentId,
      field(form, "teamId") || null,
      Number(field(form, "revision")),
      {
        name: form.get("name"),
        captainPosition: form.get("captainPosition"),
        players: POSITIONS.map((position) => ({
          position,
          memberId: form.get(`member-${position}`),
          comment: form.get(`comment-${position}`),
        })),
      },
    );
    return `/tournaments/${tournamentId}/teams/${id}`;
  });
  if (!field(form, "teamId") && result?.status === "success" && result.href)
    redirect(result.href);
  return result;
}
export async function archiveTournamentAction(
  _state: TournamentActionState,
  form: FormData,
) {
  return run(async () => {
    const archived = field(form, "archived");
    if (!["true", "false"].includes(archived))
      throw new TournamentInputError("보관 여부를 확인하세요.");
    const tournamentId = field(form, "tournamentId");
    const teamId = field(form, "teamId");
    if (teamId)
      await setTournamentTeamArchived(
        tournamentId,
        teamId,
        archived === "true",
      );
    else await setTournamentArchived(tournamentId, archived === "true");
  });
}
