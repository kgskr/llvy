import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { getPendingUpload } from "@/lib/pending-upload-store";
import { matchesUploadActor } from "@/lib/upload-actor";
import { tournamentUploadResult } from "@/lib/tournament-games";
import { isUuid } from "@/lib/validation";
export const runtime = "nodejs";
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string; uploadId: string }> },
) {
  const headers = { "Cache-Control": "private, no-store" };
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers },
    );
  const { id, uploadId } = await context.params;
  if (!isUuid(id) || !isUuid(uploadId))
    return NextResponse.json({ error: "Not found" }, { status: 404, headers });
  const pending = await getPendingUpload(uploadId);
  if (
    !pending ||
    !matchesUploadActor(pending, session) ||
    pending.tournamentContext?.tournamentId !== id
  )
    return NextResponse.json({ error: "Not found" }, { status: 404, headers });
  if (pending.tournamentResult)
    return NextResponse.json(
      {
        state: "processed",
        ...(await tournamentUploadResult(
          session,
          pending.tournamentResult,
          uploadId,
        )),
      },
      { headers },
    );
  return NextResponse.json(
    {
      uploadId,
      state: pending.state,
      ...(pending.state === "failed"
        ? {
            errorCode:
              pending.auditMetadata?.failure?.reason ?? "processing_failed",
          }
        : {}),
    },
    { headers },
  );
}
