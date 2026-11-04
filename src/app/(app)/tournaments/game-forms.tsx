"use client";
import { useState } from "react";
import {
  preserveTournamentFormInputs,
  useTournamentAction,
} from "./form-feedback";
import { tournamentGameAction } from "./game-actions";
import { ReplayFields, type ReplayTeamOption } from "./replay-fields";
import type { TournamentReplayContext } from "@/lib/tournament-replay-input";
type Game = {
  id: string;
  tournamentId: string;
  revision: number;
  kind: string;
  reviewState: string;
  excludedAt: string | null;
};
function Ids({ game }: { game: Game }) {
  return (
    <>
      <input type="hidden" name="tournamentId" value={game.tournamentId} />
      <input type="hidden" name="gameId" value={game.id} />
      <input type="hidden" name="revision" value={game.revision} />
    </>
  );
}
export function GameStateForm({ game }: { game: Game }) {
  const [state, action, pending] = useTournamentAction(tournamentGameAction);
  return (
    <form className="stack" action={action} ref={preserveTournamentFormInputs}>
      <Ids game={game} />
      <label>
        재검토 사유 (재검토 시 필수)
        <input name="reason" />
      </label>
      <div className="upload-actions">
        {game.kind === "official" && (
          <button
            className="button"
            name="operation"
            value={game.reviewState === "confirmed" ? "reopen" : "confirm"}
            disabled={pending}
          >
            {game.reviewState === "confirmed"
              ? "사유를 남기고 재검토"
              : "출전자 확인 후 확정"}
          </button>
        )}
        <button
          className="button button-secondary"
          name="operation"
          value={game.excludedAt ? "restore" : "exclude"}
          disabled={pending}
        >
          {game.excludedAt ? "경기 복원" : "경기 제외"}
        </button>
      </div>
      <p
        role="status"
        className={state?.status === "error" ? "form-error" : "muted"}
      >
        {state?.message}
      </p>
    </form>
  );
}
export function GameCorrectionForm({
  game,
  initial,
  teams,
}: {
  game: Game;
  initial: TournamentReplayContext;
  teams: ReplayTeamOption[];
}) {
  const [state, action, pending] = useTournamentAction(tournamentGameAction);
  const [context, setContext] = useState(initial);
  return (
    <form className="stack" action={action} ref={preserveTournamentFormInputs}>
      <Ids game={game} />
      <input type="hidden" name="operation" value="correct" />
      <ReplayFields value={context} onChange={setContext} teams={teams} />
      <label>
        정정 사유
        <input name="reason" required />
      </label>
      <p className="muted">
        공식 경기 정정은 다시 검토 상태가 됩니다. 원본 승패와 통계는 유지됩니다.
      </p>
      <button className="button" disabled={pending}>
        경기 정보 정정
      </button>
      <p
        role="status"
        className={state?.status === "error" ? "form-error" : "muted"}
      >
        {state?.message}
      </p>
    </form>
  );
}
