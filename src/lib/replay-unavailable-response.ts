import { NextResponse } from "next/server";

export function replayUnavailableResponse() {
  return NextResponse.json(
    {
      code: "replay_submission_unavailable",
      error: "리플레이 등록이 일시 중지되었습니다. 잠시 후 다시 시도하세요.",
    },
    {
      status: 503,
      headers: { "Cache-Control": "private, no-store", "Retry-After": "30" },
    },
  );
}
