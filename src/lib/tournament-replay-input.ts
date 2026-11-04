import { isUuid } from "@/lib/validation";
import { validateGameDateInput } from "@/lib/game-date";
import { TournamentInputError } from "@/lib/tournament-input";
export type TournamentSide =
  | { kind: "registered"; teamId: string; rosterId: string }
  | { kind: "scrim_opponent"; teamId: null; rosterId: null };
export type TournamentReplayContext = {
  tournamentId: string;
  kind: "official" | "scrim";
  playedAt: string;
  blue: TournamentSide;
  red: TournamentSide;
};
export function tournamentReplayContext(
  value: unknown,
): TournamentReplayContext {
  if (!value || typeof value !== "object")
    throw new TournamentInputError("경기 정보를 확인하세요.");
  const v = value as Record<string, unknown>;
  if (
    !isUuid(v.tournamentId) ||
    !["official", "scrim"].includes(String(v.kind))
  )
    throw new TournamentInputError("대회와 경기 유형을 선택하세요.");
  const date = validateGameDateInput(v.playedAt);
  if (!date.ok) throw new TournamentInputError(date.error);
  function side(value: unknown): TournamentSide {
    if (!value || typeof value !== "object")
      throw new TournamentInputError("양쪽 팀을 선택하세요.");
    const s = value as Record<string, unknown>;
    if (s.kind === "scrim_opponent" && s.teamId == null && s.rosterId == null)
      return { kind: "scrim_opponent", teamId: null, rosterId: null };
    if (s.kind === "registered" && isUuid(s.teamId) && isUuid(s.rosterId))
      return { kind: "registered", teamId: s.teamId, rosterId: s.rosterId };
    throw new TournamentInputError("팀과 명단 버전을 선택하세요.");
  }
  const blue = side(v.blue),
    red = side(v.red);
  if (
    (blue.kind === "scrim_opponent" && red.kind === "scrim_opponent") ||
    (v.kind === "official" &&
      (blue.kind !== "registered" || red.kind !== "registered")) ||
    (blue.teamId && blue.teamId === red.teamId)
  )
    throw new TournamentInputError(
      "서로 다른 등록 팀을 선택하세요. 스크림은 한쪽만 대항팀일 수 있습니다.",
    );
  return {
    tournamentId: v.tournamentId,
    kind: v.kind as "official" | "scrim",
    playedAt: date.date,
    blue,
    red,
  };
}
