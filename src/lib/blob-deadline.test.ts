import { it, expect, vi } from "vitest";
import { withinBlobDeadline } from "./blob-deadline";
vi.mock("server-only", () => ({}));

it("bounds a stalled deletion even when the provider ignores abort", async () => {
  vi.useFakeTimers();
  try {
    const stopped = vi.fn();
    const request = withinBlobDeadline(5000, (signal) => {
      signal.addEventListener("abort", stopped);
      return new Promise(() => {});
    });
    const assertion = expect(request).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(5000);
    await assertion;
    expect(stopped).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
