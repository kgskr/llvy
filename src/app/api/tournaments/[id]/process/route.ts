import { processWebReplay } from "@/lib/process-web-replay";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return processWebReplay(request, (await context.params).id);
}
