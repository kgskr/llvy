"use client";
import Link from "next/link";
import type {
  TournamentReplayContext,
  TournamentSide,
} from "@/lib/tournament-replay-input";
export type ReplayTeamOption = {
  id: string;
  name: string;
  currentRosterId: string;
  archived?: boolean;
  rosters: { id: string; version: number }[];
};
export function initialReplayContext(
  tournamentId: string,
  date: string,
  teams: ReplayTeamOption[],
): TournamentReplayContext {
  const side = (index: number): TournamentSide => ({
    kind: "registered",
    teamId: teams[index]?.id ?? "",
    rosterId: teams[index]?.currentRosterId ?? "",
  });
  return {
    tournamentId,
    kind: "official",
    playedAt: date,
    blue: side(0),
    red: side(1),
  };
}
export function ReplayFields({
  value,
  onChange,
  teams,
}: {
  value: TournamentReplayContext;
  onChange: (v: TournamentReplayContext) => void;
  teams: ReplayTeamOption[];
}) {
  return (
    <div className="stack">
      <label>
        경기 유형
        <select
          value={value.kind}
          onChange={(e) => {
            const kind = e.target.value as "official" | "scrim";
            const registered = (side: TournamentSide): TournamentSide =>
              kind === "official" && side.kind === "scrim_opponent"
                ? { kind: "registered", teamId: "", rosterId: "" }
                : side;
            onChange({
              ...value,
              kind,
              blue: registered(value.blue),
              red: registered(value.red),
            });
          }}
        >
          <option value="official">공식 경기</option>
          <option value="scrim">스크림</option>
        </select>
      </label>
      <label>
        실제 경기 날짜
        <input
          type="date"
          value={value.playedAt}
          required
          onChange={(e) => onChange({ ...value, playedAt: e.target.value })}
        />
      </label>
      <p className="muted">
        파일을 올리는 날짜와 실제 경기 날짜는 다를 수 있습니다. 공식 경기는 저장
        후 관리자 검토가 필요합니다.
      </p>
      <div className="tournament-fields">
        {(["blue", "red"] as const).map((key) => {
          const side = value[key];
          const team = teams.find((t) => t.id === side.teamId);
          return (
            <fieldset className="tournament-player" key={key}>
              <legend>{key === "blue" ? "블루 (100)" : "레드 (200)"}</legend>
              <label>
                팀
                <select
                  value={
                    side.kind === "scrim_opponent" ? "opponent" : side.teamId
                  }
                  required
                  onChange={(e) => {
                    const selected = teams.find((t) => t.id === e.target.value);
                    onChange({
                      ...value,
                      [key]:
                        e.target.value === "opponent"
                          ? {
                              kind: "scrim_opponent",
                              teamId: null,
                              rosterId: null,
                            }
                          : {
                              kind: "registered",
                              teamId: e.target.value,
                              rosterId: selected?.currentRosterId ?? "",
                            },
                    });
                  }}
                >
                  <option value="">팀 선택</option>
                  {teams.map((t) => (
                    <option value={t.id} key={t.id}>
                      {t.name}
                      {t.archived ? " (보관됨)" : ""}
                    </option>
                  ))}
                  {value.kind === "scrim" && (
                    <option value="opponent">스크림 대항팀</option>
                  )}
                </select>
              </label>
              {team?.archived && (
                <p className="form-note">
                  보관된 팀입니다. 이 팀으로 정정하려면{" "}
                  <Link
                    href={`/tournaments/${value.tournamentId}/teams/${team.id}`}
                  >
                    팀을 먼저 복원하세요
                  </Link>
                  .
                </p>
              )}
              {side.kind === "registered" && (
                <label>
                  명단 버전
                  <select
                    value={side.rosterId}
                    required
                    onChange={(e) =>
                      onChange({
                        ...value,
                        [key]: { ...side, rosterId: e.target.value },
                      })
                    }
                  >
                    <option value="">명단 선택</option>
                    {team?.rosters.map((r) => (
                      <option value={r.id} key={r.id}>
                        버전 {r.version}
                        {r.id === team.currentRosterId ? " (현재)" : ""}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </fieldset>
          );
        })}
      </div>
      <input type="hidden" name="context" value={JSON.stringify(value)} />
    </div>
  );
}
