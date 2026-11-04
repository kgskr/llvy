import { isReplaySubmissionUnavailable } from "@/lib/replay-policy";
import { replayUnavailableResponse } from "@/lib/replay-unavailable-response";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { canUpload } from "@/lib/capabilities";
import { getBlobStoreConfig } from "@/lib/blob-store";
import {
  createPendingUpload,
  UploadBudgetExceeded,
} from "@/lib/pending-upload-store";
import { tournamentReplayContext } from "@/lib/tournament-replay-input";
import { TournamentInputError } from "@/lib/tournament-input";
import { ForbiddenError, UnauthorizedError } from "@/lib/auth-errors";
export const runtime = "nodejs";
export async function POST(
  request: Request,
  route: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getSession();
    if (!session)
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canUpload(session.role))
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const { id } = await route.params;
    const body: unknown = await request.json();
    if (!body || typeof body !== "object")
      throw new TournamentInputError("업로드 정보를 확인하세요.");
    const data = body as Record<string, unknown>;
    if (
      typeof data.filename !== "string" ||
      !data.filename.toLowerCase().endsWith(".rofl")
    )
      throw new TournamentInputError(".rofl 파일을 선택하세요.");
    const context = tournamentReplayContext(data.context);
    if (context.tournamentId !== id)
      throw new TournamentInputError("대회 정보가 일치하지 않습니다.");
    const { access } = getBlobStoreConfig();
    const created = await createPendingUpload(
      session.token,
      session,
      data.filename,
      context,
    );
    return NextResponse.json(
      { ...created, access },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    if (isReplaySubmissionUnavailable(error))
      return replayUnavailableResponse();
    const status =
      error instanceof UploadBudgetExceeded
        ? 429
        : error instanceof UnauthorizedError
          ? 401
          : error instanceof ForbiddenError
            ? 403
            : error instanceof TournamentInputError ||
                error instanceof SyntaxError
              ? 400
              : 503;
    return NextResponse.json(
      {
        error:
          error instanceof TournamentInputError
            ? error.message
            : status === 429
              ? "업로드 한도에 도달했습니다."
              : "업로드를 예약하지 못했습니다.",
      },
      { status },
    );
  }
}
