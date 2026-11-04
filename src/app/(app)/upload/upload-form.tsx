"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";

import { UPLOAD_BUDGET } from "@/lib/limits";

import type { UploadState, UploadTarget } from "./upload-file";
import {
  eligible,
  MAX_UPLOAD_FILES,
  summarize,
  UploadQueue,
} from "./upload-queue";

function statusLabel(state: UploadState): string {
  switch (state.kind) {
    case "queued":
      return "대기 중";
    case "reserving":
      return "업로드 준비 중";
    case "uploading":
      return "업로드 중";
    case "processing":
      return "파싱 및 저장 중";
    case "succeeded":
      return state.reviewState === "pending_review"
        ? "저장 완료 · 공식 경기 검토 대기"
        : "저장 완료";
    case "duplicate":
      return "이미 저장된 리플레이";
    case "failed":
      return state.contextInvalid
        ? "경기 정보 확인 필요"
        : state.retryable
          ? "업로드 실패"
          : "파일 확인 필요";
    case "unknown":
      return "결과 확인 필요";
    case "not_started":
      return "업로드하지 않음";
  }
}

export default function UploadForm({ target }: { target?: UploadTarget } = {}) {
  const [queue] = useState(() => new UploadQueue(undefined, target));
  const { items, busy, notice, contextError } = useSyncExternalStore(
    queue.subscribe,
    queue.getSnapshot,
    queue.getSnapshot,
  );
  useEffect(() => () => queue.dispose(), [queue]);
  const current = items.find(({ state }) =>
    ["reserving", "uploading", "processing"].includes(state.kind),
  );
  const canStart =
    !contextError && items.some(({ state }) => eligible(state, "selected"));
  const canRetry =
    !contextError && items.some(({ state }) => eligible(state, "retry"));
  const canContinue =
    !contextError && items.some(({ state }) => eligible(state, "continue"));
  const needsLogin = items.some(
    ({ state }) => state.kind === "failed" && state.login,
  );

  return (
    <section className="card stack upload-form">
      <div>
        <h1>{target ? "대회 리플레이 업로드" : "리플레이 업로드"}</h1>
        <p className="muted">
          League 클라이언트에서 내려받은 .rofl 파일을 선택하면 순서대로 게임
          정보와 참가자 전적을 추출해 저장합니다.
        </p>
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void queue.start();
        }}
        className="stack"
      >
        <div className="field">
          <label htmlFor="replay">리플레이 파일 (.rofl)</label>
          <input
            id="replay"
            type="file"
            accept=".rofl"
            multiple
            disabled={busy || Boolean(contextError)}
            aria-describedby="upload-selection-note upload-lifetime-note"
            onChange={(event) => {
              queue.select(Array.from(event.currentTarget.files ?? []));
              // Keep File references in the queue; allow selecting the same files again.
              event.currentTarget.value = "";
            }}
          />
          <p className="form-note" id="upload-selection-note">
            한 번에 최대 {MAX_UPLOAD_FILES}개 · 파일당 최대 64MiB. 새 파일을
            선택하면 이전 목록과 결과가 교체됩니다.
          </p>
        </div>
        <p className="form-note">
          업로드 예약은 24시간 창 기준 계정당 {UPLOAD_BUDGET.perAccount}회,
          서비스 전체 {UPLOAD_BUDGET.global}회까지입니다. 웹과 데스크톱의
          사용량을 합산하며, 실패·중복도 예약 횟수를 사용합니다. 선택한 개수만큼
          업로드할 수 있다는 뜻은 아닙니다.
        </p>
        <p className="form-note" id="upload-lifetime-note">
          새로고침·페이지 이동·재로그인 시 선택 목록과 결과는 복원되지 않습니다.
          이미 처리 중인 파일은 계속 저장될 수 있습니다.
        </p>
        <div className="upload-actions">
          <button type="submit" className="button" disabled={busy || !canStart}>
            {busy ? "처리 중…" : "선택한 파일 업로드"}
          </button>
          <button
            type="button"
            className="button button-secondary"
            disabled={busy || !items.length}
            onClick={() => queue.clear()}
          >
            목록 비우기
          </button>
        </div>
      </form>

      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="upload-summary"
      >
        <p>{notice || "업로드할 파일을 선택하세요."}</p>
        {items.length > 0 && <p>{summarize(items)}</p>}
        {current && (
          <p>
            {current.file.name}: {statusLabel(current.state)}
          </p>
        )}
      </div>

      {items.length > 0 && (
        <ol className="upload-list" aria-label="선택한 리플레이와 처리 결과">
          {items.map(({ id, file, state }) => (
            <li key={id} className="upload-item">
              <div className="upload-item-heading">
                <strong className="upload-filename">{file.name}</strong>
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={busy}
                  onClick={() => queue.remove(id)}
                  aria-label={`${file.name} 목록에서 제거`}
                >
                  제거
                </button>
              </div>
              <span className="form-note">
                {file.size.toLocaleString("ko-KR")}바이트
              </span>
              <p>
                <strong>{statusLabel(state)}</strong>
              </p>
              {state.kind === "uploading" && (
                <div className="upload-progress">
                  <progress
                    max={100}
                    value={state.progress}
                    aria-label={`${file.name} 전송률`}
                  />
                  <span>{Math.round(state.progress)}%</span>
                </div>
              )}
              {"message" in state && (
                <p className={state.kind === "failed" ? "form-error" : "muted"}>
                  {state.message}
                </p>
              )}
              {(state.kind === "succeeded" || state.kind === "duplicate") &&
                (state.gameId ? (
                  <Link
                    href={
                      state.gamePath ??
                      `/games/${encodeURIComponent(state.gameId)}`
                    }
                  >
                    게임 보기 →
                  </Link>
                ) : (
                  <span className="muted">
                    이미 등록되어 있으며 원본 조회 권한은 별도로 적용됩니다.
                  </span>
                ))}
              {state.kind === "unknown" && (
                <p>
                  <Link
                    href={
                      target
                        ? `/tournaments/${target.context.tournamentId}/games?kind=${target.context.kind}&visibility=${target.context.kind === "official" ? "pending" : "active"}`
                        : "/games"
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    경기 목록 확인 (새 탭)
                  </Link>{" "}
                  · 확인 후 다시 선택하면 예약 횟수가 추가로 사용될 수 있습니다.
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
      {target && contextError && (
        <p className="form-error">
          <a href={`/tournaments/${target.context.tournamentId}/upload`}>
            경기 정보 수정
          </a>
          을 눌러 팀·날짜를 확인한 뒤 파일을 다시 선택하세요. 현재 목록과 결과는
          이동하면 사라집니다.
        </p>
      )}
      {(canRetry || canContinue) && (
        <div className="stack">
          <p className="form-note">
            재시도와 남은 파일 계속하기는 새 예약을 사용합니다. 중단 사유를
            확인한 뒤 실행하세요.
          </p>
          <div className="upload-actions">
            {canRetry && (
              <button
                type="button"
                className="button button-secondary"
                disabled={busy}
                onClick={() => void queue.start("retry")}
              >
                실패 파일 재시도
              </button>
            )}
            {canContinue && (
              <button
                type="button"
                className="button button-secondary"
                disabled={busy}
                onClick={() => void queue.start("continue")}
              >
                남은 파일 계속
              </button>
            )}
          </div>
        </div>
      )}
      {needsLogin && (
        <p>
          <Link
            href={{
              pathname: "/login",
              query: {
                redirectTo: target
                  ? `/tournaments/${target.context.tournamentId}/upload`
                  : "/upload",
              },
            }}
          >
            다시 로그인
          </Link>
          하면 현재 선택 목록과 결과는 사라집니다. 먼저 완료된 결과를
          확인하세요.
        </p>
      )}
    </section>
  );
}
