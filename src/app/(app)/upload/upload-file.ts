import { upload } from "@vercel/blob/client";
import type { TournamentReplayContext } from "@/lib/tournament-replay-input";
export type UploadTarget = { context: TournamentReplayContext };

export type UploadState =
  | { kind: "queued" }
  | { kind: "reserving" }
  | { kind: "uploading"; progress: number }
  | { kind: "processing" }
  | {
      kind: "succeeded" | "duplicate";
      gameId?: string;
      gamePath?: string;
      reviewState?: string;
    }
  | {
      kind: "failed";
      message: string;
      retryable: boolean;
      login?: boolean;
      contextInvalid?: boolean;
    }
  | { kind: "unknown" | "not_started"; message: string };

export type UploadDependencies = {
  fetch: typeof fetch;
  upload: typeof upload;
};

export const UPLOAD_DEADLINES = {
  reserving: 30_000,
  uploading: 300_000,
  processing: 70_000,
} as const;

type Stage = keyof typeof UPLOAD_DEADLINES;
type Binding = {
  uploadId: string;
  nonce: string;
  pathname: string;
  access: "public" | "private";
};
type Outcome = { state: UploadState; stop: boolean };
class StageEnded extends Error {}

// The SDK's token fetch can ignore abortSignal. Race each stage, not the
// entire pipeline, and revoke progress authority before attempting cancellation.
async function withinDeadline<T>(
  runSignal: AbortSignal,
  milliseconds: number,
  work: (signal: AbortSignal, active: () => boolean) => Promise<T>,
): Promise<T> {
  if (runSignal.aborted) throw new StageEnded();
  const controller = new AbortController();
  let active = true;
  let timer: ReturnType<typeof setTimeout>;
  let cancel: () => void;
  const canceled = new Promise<never>((_, reject) => {
    cancel = () => {
      active = false;
      reject(new StageEnded());
      controller.abort();
    };
    timer = setTimeout(cancel, milliseconds);
    runSignal.addEventListener("abort", cancel, { once: true });
  });
  try {
    // Promise.race attaches rejection handlers even to a late SDK rejection.
    return await Promise.race([
      work(controller.signal, () => active && !runSignal.aborted),
      canceled,
    ]);
  } finally {
    active = false;
    clearTimeout(timer!);
    runSignal.removeEventListener("abort", cancel!);
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function bindingFrom(value: unknown): Binding | null {
  const data = record(value);
  return data &&
    ["uploadId", "nonce", "pathname"].every(
      (key) => typeof data[key] === "string" && data[key].length > 0,
    ) &&
    (data.access === "public" || data.access === "private")
    ? (data as Binding)
    : null;
}

function failed(message: string, stop = true, login = false): Outcome {
  return { state: { kind: "failed", message, retryable: true, login }, stop };
}

function authorization(status: number): Outcome | null {
  if (status === 401)
    return failed(
      "로그인이 만료되었습니다. 결과를 확인한 뒤 다시 로그인하세요.",
      true,
      true,
    );
  if (status === 403)
    return failed(
      "업로드 권한을 확인할 수 없습니다. 관리자에게 권한을 확인하세요.",
    );
  return null;
}

function unknownOutcome(): Outcome {
  return {
    state: {
      kind: "unknown",
      message:
        "저장이 완료되었을 수 있습니다. 경기 목록을 확인한 뒤 필요한 파일만 다시 선택하세요.",
    },
    stop: true,
  };
}

function invalidContext(message: string): Outcome {
  return {
    state: { kind: "failed", message, retryable: false, contextInvalid: true },
    stop: true,
  };
}

async function post(
  fetcher: typeof fetch,
  url: string,
  body: unknown,
  signal: AbortSignal,
) {
  const response = await fetcher(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  // Confirmed auth/quota rejection does not require a usable response body.
  const data = [401, 403, 429].includes(response.status)
    ? null
    : record(await response.json().catch(() => null));
  return { response, data };
}

export async function uploadFile(
  file: File,
  signal: AbortSignal,
  update: (state: UploadState) => void,
  dependencies: UploadDependencies = { fetch, upload },
  target?: UploadTarget,
): Promise<Outcome> {
  let stage: Stage = "reserving";
  const checkActive = () => {
    if (signal.aborted) throw new StageEnded();
  };
  try {
    checkActive();
    update({ kind: "reserving" });
    const reservation = await withinDeadline(
      signal,
      UPLOAD_DEADLINES.reserving,
      (requestSignal) =>
        post(
          dependencies.fetch,
          target
            ? `/api/tournaments/${target.context.tournamentId}/uploads`
            : "/api/uploads",
          {
            filename: file.name,
            ...(target ? { context: target.context } : {}),
          },
          requestSignal,
        ),
    );
    checkActive();
    const auth = authorization(reservation.response.status);
    if (auth) return auth;
    if (reservation.response.status === 429)
      return {
        state: {
          kind: "not_started",
          message:
            "업로드 예약 한도에 도달했습니다. 나중에 남은 파일을 계속할 수 있습니다.",
        },
        stop: true,
      };
    if (
      reservation.response.status === 503 &&
      reservation.data?.code === "replay_submission_unavailable"
    )
      return failed(
        "리플레이 등록이 일시 중지되었습니다. 잠시 후 다시 시도하세요.",
      );
    const binding = bindingFrom(reservation.data);
    if (
      target &&
      reservation.response.status === 400 &&
      typeof reservation.data?.error === "string"
    )
      return invalidContext(reservation.data.error);
    if (!reservation.response.ok || !binding)
      return failed(
        "업로드를 준비하지 못했습니다. 연결과 서비스 상태를 확인한 뒤 다시 시도하세요.",
      );

    stage = "uploading";
    checkActive();
    update({ kind: "uploading", progress: 0 });
    const blob = await withinDeadline(
      signal,
      UPLOAD_DEADLINES.uploading,
      (requestSignal, active) =>
        dependencies.upload(binding.pathname, file, {
          access: binding.access,
          handleUploadUrl: "/api/blob/upload",
          contentType: "application/octet-stream",
          clientPayload: JSON.stringify({
            uploadId: binding.uploadId,
            nonce: binding.nonce,
          }),
          abortSignal: requestSignal,
          onUploadProgress: ({ percentage }) => {
            if (active() && Number.isFinite(percentage))
              update({
                kind: "uploading",
                progress: Math.max(0, Math.min(100, percentage)),
              });
          },
        }),
    );
    checkActive();
    if (typeof blob.url !== "string" || !blob.url)
      return failed(
        "파일 전송 결과를 확인하지 못했습니다. 연결과 로그인 상태를 확인하세요.",
      );

    stage = "processing";
    checkActive();
    update({ kind: "processing" });
    const { response, data } = await withinDeadline(
      signal,
      UPLOAD_DEADLINES.processing,
      (requestSignal) =>
        post(
          dependencies.fetch,
          target
            ? `/api/tournaments/${target.context.tournamentId}/process`
            : "/api/process",
          {
            uploadId: binding.uploadId,
            nonce: binding.nonce,
            blobUrl: blob.url,
            originalFilename: file.name,
            lastModified: file.lastModified,
          },
          requestSignal,
        ),
    );
    checkActive();
    const processAuth = authorization(response.status);
    if (processAuth) return processAuth;
    if (
      response.status === 503 &&
      data?.code === "replay_submission_unavailable"
    )
      return failed(
        "리플레이 등록이 일시 중지되어 저장하지 않았습니다. 잠시 후 다시 시도하세요.",
      );
    if (response.ok) {
      if (target && data?.duplicate === true && data.gameId === undefined)
        return { state: { kind: "duplicate" }, stop: false };
      if (
        typeof data?.gameId !== "string" ||
        !data.gameId ||
        typeof data.duplicate !== "boolean"
      )
        return unknownOutcome();
      return {
        state: {
          kind: data.duplicate ? "duplicate" : "succeeded",
          gameId: data.gameId,
          ...(target
            ? {
                gamePath: `/tournaments/${target.context.tournamentId}/games/${encodeURIComponent(data.gameId)}`,
                reviewState:
                  data.reviewState === "pending_review"
                    ? "pending_review"
                    : "confirmed",
              }
            : {}),
        },
        stop: false,
      };
    }
    if (
      target &&
      response.status === 409 &&
      data?.code === "tournament_context_invalid"
    )
      return invalidContext(
        typeof data.error === "string" ? data.error : "경기 정보를 확인하세요.",
      );
    if (
      response.status === 409 &&
      ["replay_context_conflict", "tournament_context_invalid"].includes(
        String(data?.code),
      )
    )
      return {
        state: {
          kind: "failed",
          message:
            typeof data?.error === "string"
              ? data.error
              : "경기 분류를 확인하세요.",
          retryable: false,
        },
        stop: false,
      };
    if (
      [400, 410, 413, 422].includes(response.status) &&
      typeof data?.error === "string"
    )
      return failed(`파일 처리에 실패했습니다: ${data.error}`, false);
    if (
      response.status === 502 &&
      data?.error === "Could not download the uploaded file."
    )
      return failed(
        "저장소에서 파일을 읽지 못해 저장 전에 중단되었습니다. 연결과 서비스 상태를 확인하세요.",
      );
    if (
      response.status === 503 &&
      [
        "Authentication is unavailable.",
        "Upload storage is unavailable.",
      ].includes(String(data?.error))
    )
      return failed(
        "인증 또는 저장소를 이용할 수 없어 처리를 시작하지 못했습니다. 잠시 후 다시 시도하세요.",
      );
    return unknownOutcome();
  } catch {
    if (stage === "processing") return unknownOutcome();
    return failed(
      stage === "reserving"
        ? "업로드 준비 응답을 받지 못했습니다. 연결을 확인하세요. 예약 횟수가 이미 사용되었을 수 있습니다."
        : "파일 전송을 완료하지 못했거나 대기 시간이 초과되었습니다. 연결과 로그인 상태를 확인한 뒤 다시 시도하세요.",
    );
  }
}
