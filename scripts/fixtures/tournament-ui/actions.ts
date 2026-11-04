import {
  tournamentInput,
  TournamentInputError,
} from "../../../src/lib/tournament-input";
import type { TournamentActionState } from "../../../src/app/(app)/tournaments/actions";

export type TournamentValues = ReturnType<typeof tournamentInput> & {
  id: string;
};

export const fixture = {
  calls: 0,
  saved: null as TournamentValues | null,
  onSaved: null as ((value: TournamentValues) => void) | null,
  applyServerProps: () => {},
};

// Only persistence, authorization and RSC transport are replaced. Validation
// and its name-preservation behavior come from the application's real module.
export async function saveTournamentAction(
  _previous: TournamentActionState,
  form: FormData,
): Promise<TournamentActionState> {
  fixture.calls++;
  try {
    const saved = {
      id: String(form.get("id") || "cup"),
      ...tournamentInput({
        name: form.get("name"),
        startsOn: form.get("startsOn"),
        endsOn: form.get("endsOn"),
        status: form.get("status"),
      }),
    };
    fixture.saved = saved;
    if (!fixture.onSaved) throw new Error("Fixture handler is not ready");
    fixture.onSaved(saved);
    return {
      status: "success",
      message: "저장했습니다.",
      href: `/tournaments/${saved.id}`,
    };
  } catch (error) {
    if (error instanceof TournamentInputError)
      return { status: "error", message: error.message };
    throw error;
  }
}

export async function saveTeamAction(): Promise<never> {
  throw new Error("Unexpected team action in tournament form fixture");
}
export async function archiveTournamentAction(): Promise<never> {
  throw new Error("Unexpected archive action in tournament form fixture");
}
