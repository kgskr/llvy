import { isStorageText } from "@/lib/storage-text";
import { isUuid } from "@/lib/validation";

export const POSITIONS = [
  "TOP",
  "JUNGLE",
  "MIDDLE",
  "BOTTOM",
  "UTILITY",
] as const;
export type TournamentPosition = (typeof POSITIONS)[number];
export const TOURNAMENT_STATES = [
  "preparing",
  "ongoing",
  "completed",
  "cancelled",
] as const;
export const TOURNAMENT_STATE_LABELS: Record<string, string> = {
  preparing: "준비",
  ongoing: "진행",
  completed: "종료",
  cancelled: "취소",
};
export class TournamentInputError extends Error {}
export function tournamentText(
  value: unknown,
  label: string,
  optional = false,
): string | null {
  if (
    typeof value !== "string" ||
    !isStorageText(value) ||
    [...value].length > 100 ||
    (!optional && !value.trim())
  )
    throw new TournamentInputError(
      `${label}은(는) 공백 포함 100자 이내로 입력하세요.`,
    );
  return optional && value === "" ? null : value;
}
export function calendarDate(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value < "0001-01-01"
  )
    throw new TournamentInputError("올바른 날짜를 입력하세요.");
  const date = new Date(`${value}T00:00:00Z`);
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  )
    throw new TournamentInputError("실제로 존재하는 날짜를 입력하세요.");
  return value;
}
export function tournamentInput(value: {
  name: unknown;
  startsOn: unknown;
  endsOn: unknown;
  status: unknown;
}) {
  const name = tournamentText(value.name, "대회 이름")!;
  const startsOn = calendarDate(value.startsOn);
  const endsOn =
    value.endsOn === "" || value.endsOn === null
      ? null
      : calendarDate(value.endsOn);
  if (endsOn && endsOn < startsOn)
    throw new TournamentInputError("종료일은 시작일 이후로 입력하세요.");
  if (
    !TOURNAMENT_STATES.includes(
      value.status as (typeof TOURNAMENT_STATES)[number],
    )
  )
    throw new TournamentInputError("대회 상태를 확인하세요.");
  return { name, startsOn, endsOn, status: value.status as string };
}
export type RosterInput = {
  name: string;
  captainPosition: TournamentPosition;
  players: {
    position: TournamentPosition;
    memberId: string;
    comment: string | null;
  }[];
};
export function rosterInput(value: unknown): RosterInput {
  if (!value || typeof value !== "object")
    throw new TournamentInputError("팀 명단을 확인하세요.");
  const data = value as Record<string, unknown>;
  const name = tournamentText(data.name, "팀 이름")!;
  if (!Array.isArray(data.players) || data.players.length !== 5)
    throw new TournamentInputError("모임원 5명을 선택하세요.");
  const players = data.players.map((item: unknown) => {
    if (!item || typeof item !== "object")
      throw new TournamentInputError("팀 명단을 확인하세요.");
    const p = item as Record<string, unknown>;
    if (
      !isUuid(p.memberId) ||
      !POSITIONS.includes(p.position as TournamentPosition)
    )
      throw new TournamentInputError("모임원과 포지션을 확인하세요.");
    return {
      memberId: p.memberId,
      position: p.position as TournamentPosition,
      comment: tournamentText(p.comment ?? "", "코멘트", true),
    };
  });
  if (
    new Set(players.map((p) => p.memberId)).size !== 5 ||
    new Set(players.map((p) => p.position)).size !== 5
  )
    throw new TournamentInputError(
      "서로 다른 5명을 포지션별로 한 명씩 선택하세요.",
    );
  if (!POSITIONS.includes(data.captainPosition as TournamentPosition))
    throw new TournamentInputError("명단에서 팀장 한 명을 선택하세요.");
  return {
    name,
    players,
    captainPosition: data.captainPosition as TournamentPosition,
  };
}
