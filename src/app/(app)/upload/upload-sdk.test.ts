import { upload } from "@vercel/blob/client";
import { getGlobalDispatcher, MockAgent, setGlobalDispatcher } from "undici";
import { afterEach, expect, it, vi } from "vitest";

import { UPLOAD_DEADLINES, type UploadDependencies } from "./upload-file";
import { UploadQueue } from "./upload-queue";

const flush = async () => {
  for (let i = 0; i < 60; i++) await Promise.resolve();
};
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it.each(["token", "invalid JSON"])(
  "installed SDK: an unresolved token request releases the queue; late %s cannot resume it",
  async (lateResponse) => {
    // Native Response lazily initializes Node's bundled Undici. In Node 26
    // that initialization replaces the legacy dispatcher used by this SDK.
    // Complete it before saving/replacing the dispatcher for the test.
    void Response;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubEnv("VERCEL_BLOB_API_URL", "https://blob.test");
    const original = getGlobalDispatcher();
    const agent = new MockAgent();
    agent.disableNetConnect();
    setGlobalDispatcher(agent);
    let release!: (body: string) => void;
    const pendingToken = new Promise<string>((resolve) => {
      release = resolve;
    });
    const token = JSON.stringify({
      clientToken: "vercel_blob_client_mockstore_testtoken",
    });
    // Undici supports asynchronous response data; its public type omits Promise.
    agent
      .get("https://upload.test")
      .intercept({ path: "/api/blob/upload", method: "POST" })
      .reply(200, () => pendingToken as unknown as string);
    agent
      .get("https://upload.test")
      .intercept({ path: "/api/blob/upload", method: "POST" })
      .reply(200, token);
    agent
      .get("https://blob.test")
      .intercept({ path: "/?pathname=replays%2F2.rofl", method: "PUT" })
      .reply(200, {
        url: "https://blob.test/replays/2.rofl",
        pathname: "replays/2.rofl",
        contentType: "application/octet-stream",
        contentDisposition: "attachment",
        etag: "test",
      });
    let reservations = 0;
    const fetcher = vi.fn<typeof fetch>(async (url) =>
      url === "/api/uploads"
        ? Response.json({
            uploadId: String(++reservations),
            nonce: "nonce",
            pathname: `replays/${reservations}.rofl`,
            access: "private",
          })
        : Response.json({ gameId: "retry-game", duplicate: false }),
    );
    const settlements: string[] = [];
    const sdk: UploadDependencies["upload"] = async (
      pathname,
      file,
      options,
    ) => {
      try {
        const result = await upload(pathname, file, {
          ...options,
          handleUploadUrl: "https://upload.test/api/blob/upload",
        });
        settlements.push(pathname);
        return result;
      } catch (error) {
        settlements.push(pathname);
        throw error;
      }
    };
    const queue = new UploadQueue({ fetch: fetcher, upload: sdk });
    try {
      queue.select([
        new File(["replay"], "one.rofl"),
        new File(["replay"], "two.rofl"),
      ]);
      const running = queue.start();
      await flush();
      expect(getGlobalDispatcher()).toBe(agent);
      expect(settlements).toEqual([]);
      await vi.advanceTimersByTimeAsync(UPLOAD_DEADLINES.uploading);
      await running;
      expect(queue.getSnapshot().busy).toBe(false);
      expect(queue.getSnapshot().items.map((row) => row.state.kind)).toEqual([
        "failed",
        "not_started",
      ]);
      // The actual SDK token request is still pending after best-effort abort.
      expect(settlements).toEqual([]);
      await queue.start("retry");
      expect(queue.getSnapshot().items[0].state).toEqual({
        kind: "succeeded",
        gameId: "retry-game",
      });
      const snapshot = queue.getSnapshot();
      release(lateResponse === "token" ? token : "not JSON");
      await flush();
      await vi.advanceTimersByTimeAsync(0);
      expect(settlements).toContain("replays/1.rofl");
      expect(queue.getSnapshot()).toBe(snapshot);
      expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
        "/api/uploads",
        "/api/uploads",
        "/api/process",
      ]);
      agent.assertNoPendingInterceptors();
    } finally {
      queue.dispose();
      release(token);
      setGlobalDispatcher(original);
      await agent.close();
    }
  },
);
