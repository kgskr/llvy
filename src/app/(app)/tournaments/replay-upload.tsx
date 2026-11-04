"use client";
import { useState } from "react";
import UploadForm from "../upload/upload-form";
import {
  tournamentReplayContext,
  type TournamentReplayContext,
} from "@/lib/tournament-replay-input";
import {
  ReplayFields,
  initialReplayContext,
  type ReplayTeamOption,
} from "./replay-fields";
export function TournamentReplayUpload({
  tournamentId,
  date,
  teams,
}: {
  tournamentId: string;
  date: string;
  teams: ReplayTeamOption[];
}) {
  const [context, setContext] = useState(() =>
    initialReplayContext(tournamentId, date, teams),
  );
  const [target, setTarget] = useState<TournamentReplayContext | null>(null);
  const [error, setError] = useState("");
  return (
    <div className="stack">
      {!target ? (
        <form
          className="card stack"
          onSubmit={(e) => {
            e.preventDefault();
            try {
              setTarget(tournamentReplayContext(context));
              setError("");
            } catch (error) {
              setError(
                error instanceof Error
                  ? error.message
                  : "경기 정보를 확인하세요.",
              );
            }
          }}
        >
          <h2>경기 정보</h2>
          <ReplayFields value={context} onChange={setContext} teams={teams} />
          <button className="button">이 경기 정보로 파일 선택</button>
          <p role="status" className="form-error">
            {error}
          </p>
        </form>
      ) : (
        <>
          <p className="card">
            {target.kind === "official" ? "공식 경기" : "스크림"} ·{" "}
            {target.playedAt} ·{" "}
            {teams.find((t) => t.id === target.blue.teamId)?.name ??
              "스크림 대항팀"}{" "}
            vs{" "}
            {teams.find((t) => t.id === target.red.teamId)?.name ??
              "스크림 대항팀"}
          </p>
          <UploadForm target={{ context: target }} />
          <p className="muted">
            다른 경기 정보로 등록하려면 이 화면에 다시 들어오세요. 현재 선택한
            파일은 모두 위 팀·날짜로 등록됩니다.
          </p>
        </>
      )}
    </div>
  );
}
