"use client";
import Link from "next/link";
import {
  preserveTournamentFormInputs,
  useTournamentAction,
} from "./form-feedback";
import { useActionState, useId, useState } from "react";
import {
  POSITIONS,
  TOURNAMENT_STATES,
  TOURNAMENT_STATE_LABELS,
} from "@/lib/tournament-input";
import {
  saveTournamentAction,
  saveTeamAction,
  archiveTournamentAction,
  type TournamentActionState,
} from "./actions";

function Feedback({ state }: { state: TournamentActionState }) {
  return (
    <div aria-live="polite">
      {state && (
        <p className={state.status === "error" ? "form-error" : "muted"}>
          {state.message}{" "}
          {state.href && <Link href={state.href}>저장한 항목 보기</Link>}
        </p>
      )}
    </div>
  );
}
export function TournamentForm({
  initial,
}: {
  initial?: {
    id: string;
    name: string;
    startsOn: string;
    endsOn: string | null;
    status: string;
  };
}) {
  const [savedVersion, setSavedVersion] = useState(0);
  const [state, action, pending] = useActionState(
    async (previous: TournamentActionState, form: FormData) => {
      const next = await saveTournamentAction(previous, form);
      if (next?.status === "success") setSavedVersion((version) => version + 1);
      return next;
    },
    null,
  );
  // Refresh dirty inputs on success even when normalization saves the old value.
  // Keep action state outside this key so feedback survives the input reset.
  const formKey = JSON.stringify([
    savedVersion,
    initial?.id,
    initial?.name,
    initial?.startsOn,
    initial?.endsOn,
    initial?.status,
  ]);
  return (
    <form
      key={formKey}
      action={action}
      className="stack"
      ref={preserveTournamentFormInputs}
    >
      <input type="hidden" name="id" value={initial?.id ?? ""} />
      <label>
        대회 이름
        <input name="name" defaultValue={initial?.name ?? ""} required />
      </label>
      <div className="tournament-fields">
        <label>
          시작일
          <input
            name="startsOn"
            type="date"
            defaultValue={initial?.startsOn}
            required
          />
        </label>
        <label>
          종료일 (선택)
          <input
            name="endsOn"
            type="date"
            defaultValue={initial?.endsOn ?? ""}
          />
        </label>
        <label>
          상태
          <select name="status" defaultValue={initial?.status ?? "preparing"}>
            {TOURNAMENT_STATES.map((s) => (
              <option key={s} value={s}>
                {TOURNAMENT_STATE_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="muted">
        종료일을 비워 둘 수 있습니다. 날짜와 진행 상태는 따로 변경됩니다.
      </p>
      <button disabled={pending}>
        {pending ? "저장 중…" : initial ? "대회 수정" : "대회 만들기"}
      </button>
      <Feedback state={state} />
    </form>
  );
}
export type TeamMemberOption = { id: string; name: string; searchText: string };
export function TeamForm({
  tournamentId,
  options,
  initial,
}: {
  tournamentId: string;
  options: TeamMemberOption[];
  initial?: {
    id: string;
    revision: number;
    name: string;
    captainPosition: string;
    players: {
      position: string;
      memberId: string | null;
      memberName: string;
      comment?: string | null;
    }[];
  };
}) {
  const [state, action, pending] = useTournamentAction(saveTeamAction);
  const [search, setSearch] = useState("");
  const [players, setPlayers] = useState(() =>
    POSITIONS.map((position) => {
      const p = initial?.players.find((p) => p.position === position);
      return {
        position,
        memberId: p?.memberId ?? "",
        comment: p?.comment ?? "",
      };
    }),
  );
  const searchId = useId();
  const filtered = options.filter((m) =>
    m.searchText
      .normalize("NFKC")
      .toLocaleLowerCase()
      .includes(search.normalize("NFKC").toLocaleLowerCase().trim()),
  );
  return (
    <form action={action} className="stack" ref={preserveTournamentFormInputs}>
      <input type="hidden" name="tournamentId" value={tournamentId} />
      <input type="hidden" name="teamId" value={initial?.id ?? ""} />
      <input type="hidden" name="revision" value={initial?.revision ?? ""} />
      <label>
        팀 이름
        <input name="name" defaultValue={initial?.name ?? ""} required />
      </label>
      <label htmlFor={searchId}>모임원 이름·닉네임 검색</label>
      <input
        id={searchId}
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="이름 또는 Riot ID"
      />
      <p className="muted">
        포지션별로 서로 다른 5명을 선택하세요. 다른 팀에도 등록된 모임원을
        선택할 수 있습니다.
      </p>
      {players.map((p, index) => (
        <fieldset key={p.position} className="tournament-player">
          <legend>{p.position}</legend>
          <label>
            모임원
            <select
              name={`member-${p.position}`}
              required
              value={p.memberId}
              onChange={(e) => {
                const memberId = e.target.value;
                setPlayers((current) =>
                  current.map((row, i) =>
                    i === index ? { ...row, memberId, comment: "" } : row,
                  ),
                );
              }}
            >
              <option value="">모임원 선택</option>
              {options
                .filter((o) => o.id === p.memberId || filtered.includes(o))
                .map((o) => (
                  <option value={o.id} key={o.id}>
                    {o.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="tournament-captain">
            <input
              type="radio"
              name="captainPosition"
              value={p.position}
              defaultChecked={initial?.captainPosition === p.position}
              required
            />{" "}
            팀장
          </label>
          <label>
            관리용 코멘트
            <textarea
              name={`comment-${p.position}`}
              value={p.comment}
              onChange={(e) =>
                setPlayers((current) =>
                  current.map((row, i) =>
                    i === index ? { ...row, comment: e.target.value } : row,
                  ),
                )
              }
              rows={2}
            />
          </label>
          <span className="muted">
            {[...p.comment].length}/100자 · 관리자와 오너만 볼 수 있습니다.
          </span>
        </fieldset>
      ))}
      <button
        disabled={pending || players.some((p) => [...p.comment].length > 100)}
      >
        {pending ? "저장 중…" : initial ? "새 명단으로 저장" : "5인 팀 등록"}
      </button>
      <Feedback state={state} />
    </form>
  );
}
export function ArchiveForm({
  tournamentId,
  teamId,
  archived,
}: {
  tournamentId: string;
  teamId?: string;
  archived: boolean;
}) {
  const [state, action, pending] = useActionState(
    archiveTournamentAction,
    null,
  );
  return (
    <form
      action={action}
      className="stack"
      onReset={(event) => event.preventDefault()}
    >
      <input type="hidden" name="tournamentId" value={tournamentId} />
      <input type="hidden" name="teamId" value={teamId ?? ""} />
      <input type="hidden" name="archived" value={String(!archived)} />
      <button className="button-secondary" disabled={pending}>
        {archived ? "복원" : "보관"}
      </button>
      <Feedback state={state} />
    </form>
  );
}
