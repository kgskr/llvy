"use server";
import { revalidatePath } from "next/cache";
import { mutateTournamentGame } from "@/lib/tournament-games";
import { TournamentInputError } from "@/lib/tournament-input";
import { ForbiddenError, UnauthorizedError } from "@/lib/auth-errors";
import type { TournamentActionState } from "./actions";
export async function tournamentGameAction(
  _state: TournamentActionState,
  form: FormData,
): Promise<TournamentActionState> {
  try {
    const action = String(form.get("operation"));
    if (
      !["confirm", "reopen", "exclude", "restore", "correct"].includes(action)
    )
      throw new TournamentInputError("변경할 작업을 확인하세요.");
    const context =
      action === "correct"
        ? JSON.parse(String(form.get("context")))
        : undefined;
    await mutateTournamentGame(
      String(form.get("tournamentId")),
      String(form.get("gameId")),
      Number(form.get("revision")),
      action as Parameters<typeof mutateTournamentGame>[3],
      context,
      String(form.get("reason") ?? ""),
    );
    revalidatePath("/tournaments", "layout");
    revalidatePath("/admin");
    return { status: "success", message: "경기 정보를 저장했습니다." };
  } catch (error) {
    return {
      status: "error",
      message:
        error instanceof TournamentInputError
          ? error.message
          : error instanceof ForbiddenError
            ? "관리자 권한이 필요합니다."
            : error instanceof UnauthorizedError
              ? "다시 로그인하세요."
              : "저장하지 못했습니다. 새로고침한 뒤 다시 시도하세요.",
    };
  }
}
