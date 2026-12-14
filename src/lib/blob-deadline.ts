import "server-only";
const BLOB_WAIT_MS = 5_000;
export async function withinBlobDeadline<T>(
  remainingMs: number,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (remainingMs <= 0) throw new Error("Upload cleanup budget exhausted.");
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => {
        // AbortError stops SDK retries. The race also bounds retry backoff or
        // an SDK request that ignores cancellation; late results cannot resume us.
        controller.abort();
        reject(new Error("Upload cleanup Blob request timed out."));
      },
      Math.min(BLOB_WAIT_MS, remainingMs),
    );
  });
  try {
    return await Promise.race([work(controller.signal), expired]);
  } finally {
    clearTimeout(timer);
  }
}
