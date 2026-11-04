import { processWebReplay } from "@/lib/process-web-replay";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function POST(request: Request) {
  return processWebReplay(request);
}
