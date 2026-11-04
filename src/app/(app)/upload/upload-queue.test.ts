import { afterEach, describe, expect, it, vi } from "vitest";

import { MAX_UPLOAD_BYTES } from "@/lib/limits";
import { UPLOAD_DEADLINES, type UploadDependencies } from "./upload-file";
import { eligible, summarize, UploadQueue } from "./upload-queue";

const file = (name = "match.rofl", lastModified = 123) =>
  new File(["replay"], name, { lastModified });
const deferred = <T>() => {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const blob = {
  url: "https://blob.example/replay.rofl",
  downloadUrl: "https://blob.example/replay.rofl?download=1",
  pathname: "replay.rofl",
  contentType: "application/octet-stream",
  contentDisposition: "attachment",
  etag: "etag",
};
const binding = (id: number) => ({
  uploadId: `upload-${id}`,
  nonce: `nonce-${id}`,
  pathname: `replays/${id}.rofl`,
  access: "private",
});
const ok = (id = "game", duplicate = false) =>
  Response.json({ gameId: id, duplicate });
function harness(process?: () => Promise<Response> | Response) {
  let reservations = 0;
  const fetcher = vi.fn<typeof fetch>(async (url) =>
    url === "/api/uploads"
      ? Response.json(binding(++reservations))
      : process
        ? process()
        : ok(),
  );
  const uploader = vi.fn<UploadDependencies["upload"]>(async () => blob);
  const queue = new UploadQueue({ fetch: fetcher, upload: uploader });
  return { queue, fetcher, uploader };
}
const kinds = (queue: UploadQueue) =>
  queue.getSnapshot().items.map((item) => item.state.kind);
const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
afterEach(() => vi.useRealTimers());

describe("browser replay selection", () => {
  it("preserves canceled/oversized selections, replaces accepted lists, and keeps identical names separate", () => {
    const { queue, fetcher } = harness();
    queue.select([]);
    expect(queue.getSnapshot().items).toEqual([]);
    queue.select([file()]);
    const previous = queue.getSnapshot().items;
    queue.select([]);
    queue.select(Array.from({ length: 11 }, () => file()));
    expect(queue.getSnapshot().items).toBe(previous);
    expect(queue.getSnapshot().notice).toContain("최대 10개");
    const ten = Array.from({ length: 10 }, () => file());
    queue.select(ten);
    expect(queue.getSnapshot().items.map((item) => item.file)).toEqual(ten);
    expect(new Set(queue.getSnapshot().items.map((item) => item.id)).size).toBe(
      10,
    );
    queue.remove(queue.getSnapshot().items[0].id);
    expect(queue.getSnapshot().items).toHaveLength(9);
    queue.clear();
    expect(queue.getSnapshot().items).toHaveLength(0);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("checks extension, empty and size boundaries without reading file bodies", async () => {
    const { queue, fetcher } = harness();
    const atLimit = file("limit.ROFL"),
      tooBig = file("large.rofl");
    Object.defineProperty(atLimit, "size", { value: MAX_UPLOAD_BYTES });
    Object.defineProperty(tooBig, "size", { value: MAX_UPLOAD_BYTES + 1 });
    const read = vi.spyOn(atLimit, "arrayBuffer");
    queue.select([
      file("wrong.txt"),
      new File([], "empty.rofl"),
      tooBig,
      atLimit,
    ]);
    expect(kinds(queue)).toEqual(["failed", "failed", "failed", "queued"]);
    await queue.start();
    await queue.start("retry");
    expect(kinds(queue)).toEqual(["failed", "failed", "failed", "succeeded"]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(read).not.toHaveBeenCalled();
    queue.select([new File([], "empty.rofl")]);
    await queue.start();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe("sequential independent uploads", () => {
  it("reserves just in time with one pipeline, locks before render, and sends each binding/date", async () => {
    const processing = deferred<Response>();
    const { queue, fetcher, uploader } = harness(
      vi
        .fn()
        .mockReturnValueOnce(processing.promise)
        .mockImplementation(() => ok("second", true)),
    );
    const first = file("same.rofl", 123),
      second = file("same.rofl", 456);
    queue.select([first, second]);
    const running = queue.start();
    await queue.start();
    await queue.start("retry");
    await queue.start("continue");
    queue.select([file("replacement.rofl")]);
    queue.remove(queue.getSnapshot().items[0].id);
    queue.clear();
    await flush();
    expect(kinds(queue)).toEqual(["processing", "queued"]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(uploader).toHaveBeenCalledTimes(1);
    processing.resolve(ok("first"));
    await running;
    expect(kinds(queue)).toEqual(["succeeded", "duplicate"]);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      "/api/uploads",
      "/api/process",
      "/api/uploads",
      "/api/process",
    ]);
    for (const [index, selected] of [first, second].entries()) {
      const [, request] = fetcher.mock.calls[index * 2 + 1];
      expect(JSON.parse(String(request?.body))).toEqual({
        uploadId: `upload-${index + 1}`,
        nonce: `nonce-${index + 1}`,
        blobUrl: blob.url,
        originalFilename: selected.name,
        lastModified: selected.lastModified,
      });
      expect(uploader.mock.calls[index][1]).toBe(selected);
      expect(JSON.parse(uploader.mock.calls[index][2].clientPayload!)).toEqual({
        uploadId: `upload-${index + 1}`,
        nonce: `nonce-${index + 1}`,
      });
    }
    expect(summarize(queue.getSnapshot().items)).toContain(
      "처리 2/2 · 저장 1 · 중복 1",
    );
  });

  it.each([false, true])(
    "retains the single-file result (duplicate=%s)",
    async (duplicate) => {
      const { queue } = harness(() => ok("one", duplicate));
      queue.select([file()]);
      await queue.start();
      expect(queue.getSnapshot().items[0].state).toEqual({
        kind: duplicate ? "duplicate" : "succeeded",
        gameId: "one",
      });
    },
  );

  it("continues file rejections, retains partial results and retries only confirmed valid failures with new bindings", async () => {
    const process = vi
      .fn()
      .mockImplementationOnce(() => ok("saved"))
      .mockImplementationOnce(() =>
        Response.json({ error: "Invalid replay" }, { status: 422 }),
      )
      .mockImplementationOnce(() => ok("duplicate", true))
      .mockImplementationOnce(() => ok("retried"));
    const { queue, fetcher } = harness(process);
    queue.select([
      file("first.rofl"),
      file("bad.rofl"),
      file("duplicate.rofl"),
      file("invalid.txt"),
    ]);
    await queue.start();
    expect(kinds(queue)).toEqual([
      "succeeded",
      "failed",
      "duplicate",
      "failed",
    ]);
    await queue.start("retry");
    expect(kinds(queue)).toEqual([
      "succeeded",
      "succeeded",
      "duplicate",
      "failed",
    ]);
    expect(JSON.parse(String(fetcher.mock.calls[7][1]?.body)).uploadId).toBe(
      "upload-4",
    );
    expect(queue.getSnapshot().items[0].state).toEqual({
      kind: "succeeded",
      gameId: "saved",
    });
  });
});

describe("queue interruption", () => {
  it.each(["reservation", "processing"])(
    "stops at a known policy pause during %s and retries with a fresh reservation",
    async (stage) => {
      let blocked = true;
      let reservations = 0;
      const fetcher = vi.fn<typeof fetch>(async (url) => {
        if (
          blocked &&
          (stage === "reservation"
            ? url === "/api/uploads"
            : url === "/api/process")
        )
          return Response.json(
            { code: "replay_submission_unavailable" },
            { status: 503 },
          );
        return url === "/api/uploads"
          ? Response.json(binding(++reservations))
          : ok();
      });
      const uploader = vi.fn<UploadDependencies["upload"]>(async () => blob);
      const queue = new UploadQueue({ fetch: fetcher, upload: uploader });
      queue.select([file("paused.rofl"), file("later.rofl")]);
      await queue.start();
      expect(kinds(queue)).toEqual(["failed", "not_started"]);
      expect(queue.getSnapshot().items[0].state).toMatchObject({
        retryable: true,
        message: expect.stringContaining("일시 중지"),
      });
      const previousReservations = reservations;
      blocked = false;
      await queue.start("retry");
      expect(kinds(queue)).toEqual(["succeeded", "not_started"]);
      expect(reservations).toBe(previousReservations + 1);
      expect(
        JSON.parse(String(fetcher.mock.lastCall?.[1]?.body)).uploadId,
      ).toBe(`upload-${reservations}`);
      await queue.start("continue");
      expect(kinds(queue)).toEqual(["succeeded", "succeeded"]);
    },
  );

  it.each([
    401,
    403,
    429,
    503,
    "offline",
    "blob",
    "download",
    "unknown",
  ] as const)(
    "preserves later failures when a retry stops at %s and allows another retry",
    async (blocker) => {
      const process = vi
        .fn()
        .mockImplementationOnce(() => ok("saved"))
        .mockImplementation(() =>
          Response.json({ error: "Replay parsing failed" }, { status: 422 }),
        );
      const { queue, fetcher, uploader } = harness(process);
      queue.select([
        file("saved.rofl"),
        file("first.rofl"),
        file("later.rofl"),
      ]);
      await queue.start();
      expect(kinds(queue)).toEqual(["succeeded", "failed", "failed"]);
      const saved = queue.getSnapshot().items[0].state;
      const laterFailure = queue.getSnapshot().items[2].state;
      process.mockImplementation(() => ok("recovered"));
      if (typeof blocker === "number") {
        fetcher.mockResolvedValueOnce(
          Response.json({ error: "blocked" }, { status: blocker }),
        );
      } else if (blocker === "offline") {
        fetcher.mockRejectedValueOnce(new Error("offline"));
      } else if (blocker === "blob") {
        uploader.mockRejectedValueOnce(new Error("offline"));
      } else {
        process.mockImplementationOnce(() =>
          Response.json(
            {
              error:
                blocker === "download"
                  ? "Could not download the uploaded file."
                  : "proxy failure",
            },
            { status: 502 },
          ),
        );
      }
      const callsBeforeRetry = fetcher.mock.calls.length;
      await queue.start("retry");
      expect(fetcher.mock.calls.length - callsBeforeRetry).toBe(
        blocker === "download" || blocker === "unknown" ? 2 : 1,
      );
      expect(queue.getSnapshot().items[0].state).toEqual(saved);
      expect(queue.getSnapshot().items[2].state).toEqual(laterFailure);
      expect(eligible(queue.getSnapshot().items[2].state, "retry")).toBe(true);

      await queue.start("retry");
      expect(kinds(queue)).toEqual([
        "succeeded",
        blocker === 429
          ? "not_started"
          : blocker === "unknown"
            ? "unknown"
            : "succeeded",
        "succeeded",
      ]);
      await queue.start("continue");
      expect(kinds(queue)).toEqual([
        "succeeded",
        blocker === "unknown" ? "unknown" : "succeeded",
        "succeeded",
      ]);
      expect(queue.getSnapshot().items[0].state).toEqual(saved);
    },
  );

  it("preserves a later quota reason when continuation stops, then resumes those files", async () => {
    const { queue, fetcher } = harness();
    const quota = () => Response.json({ error: "quota" }, { status: 429 });
    fetcher
      .mockResolvedValueOnce(Response.json(binding(1)))
      .mockResolvedValueOnce(
        Response.json({ error: "invalid replay" }, { status: 422 }),
      )
      .mockResolvedValueOnce(quota());
    queue.select([
      file("first.rofl"),
      file("quota.rofl"),
      file("waiting.rofl"),
    ]);
    await queue.start();
    expect(kinds(queue)).toEqual(["failed", "not_started", "not_started"]);
    const waiting = queue
      .getSnapshot()
      .items.slice(1)
      .map(({ state }) => state);
    fetcher.mockResolvedValueOnce(quota());
    await queue.start("retry");
    expect(kinds(queue)).toEqual(["not_started", "not_started", "not_started"]);
    fetcher.mockResolvedValueOnce(
      Response.json({ error: "offline" }, { status: 503 }),
    );
    await queue.start("continue");
    expect(kinds(queue)).toEqual(["failed", "not_started", "not_started"]);
    expect(
      queue
        .getSnapshot()
        .items.slice(1)
        .map(({ state }) => state),
    ).toEqual(waiting);
    await queue.start("continue");
    expect(kinds(queue)).toEqual(["failed", "succeeded", "succeeded"]);
    await queue.start("retry");
    expect(kinds(queue)).toEqual(["succeeded", "succeeded", "succeeded"]);
  });

  it.each([401, 403, 429, 503])(
    "stops reservation HTTP %s and explicitly resumes waiting rows",
    async (status) => {
      const { queue, fetcher, uploader } = harness();
      fetcher.mockResolvedValueOnce(
        Response.json({ error: "blocked" }, { status }),
      );
      queue.select([file(), file()]);
      await queue.start();
      expect(kinds(queue)).toEqual([
        status === 429 ? "not_started" : "failed",
        "not_started",
      ]);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(uploader).not.toHaveBeenCalled();
      if (status === 401)
        expect(queue.getSnapshot().items[0].state).toMatchObject({
          login: true,
        });
      await queue.start("continue");
      expect(kinds(queue)).toEqual(
        status === 429 ? ["succeeded", "succeeded"] : ["failed", "succeeded"],
      );
    },
  );

  it.each([
    [400, "binding", "failed", false],
    [410, "expired", "failed", false],
    [413, "large", "failed", false],
    [422, "bad replay", "failed", false],
    [401, "Unauthorized", "failed", true],
    [403, "Forbidden", "failed", true],
    [503, "Authentication is unavailable.", "failed", true],
    [503, "Upload storage is unavailable.", "failed", true],
    [502, "Could not download the uploaded file.", "failed", true],
    [502, "proxy failure", "unknown", true],
    [503, "proxy failure", "unknown", true],
    [409, "consumed", "unknown", true],
    [500, "ingest", "unknown", true],
  ] as const)(
    "classifies process %s / %s",
    async (status, error, kind, stop) => {
      const { queue, fetcher, uploader } = harness(() =>
        Response.json({ error }, { status }),
      );
      queue.select([file(), file()]);
      await queue.start();
      expect(kinds(queue)).toEqual([kind, stop ? "not_started" : kind]);
      expect(fetcher).toHaveBeenCalledTimes(stop ? 2 : 4);
      expect(uploader).toHaveBeenCalledTimes(stop ? 1 : 2);
      if (kind === "unknown") {
        await queue.start("retry");
        expect(fetcher).toHaveBeenCalledTimes(2);
      }
    },
  );

  it.each([
    () => new Response("bad JSON", { status: 200 }),
    () => new Response("proxy failure", { status: 502 }),
    () => Response.json({ gameId: "game" }),
    () => Response.json({ gameId: "", duplicate: false }),
    () => Response.json(null),
    () => Promise.reject(new Error("response lost")),
  ])(
    "marks unreadable/unusable processing outcomes unknown",
    async (response) => {
      const { queue, fetcher } = harness(response);
      queue.select([file(), file()]);
      await queue.start();
      expect(kinds(queue)).toEqual(["unknown", "not_started"]);
      expect(fetcher).toHaveBeenCalledTimes(2);
    },
  );

  it.each(["reservation", "blob"])(
    "stops %s transport failures without inferring authentication from text",
    async (stage) => {
      const { queue, fetcher, uploader } = harness();
      if (stage === "reservation")
        fetcher.mockRejectedValueOnce(new Error("offline"));
      else uploader.mockRejectedValueOnce(new Error("Unauthorized 401 token"));
      queue.select([file(), file()]);
      await queue.start();
      expect(kinds(queue)).toEqual(["failed", "not_started"]);
      expect(queue.getSnapshot().items[0].state).toMatchObject({
        login: false,
      });
      expect(fetcher).toHaveBeenCalledTimes(1);
    },
  );
});

describe("deadlines and page lifetime", () => {
  it.each(["reserving", "uploading", "processing"] as const)(
    "bounds %s even if the transport ignores abort",
    async (stage) => {
      vi.useFakeTimers();
      const pending = deferred<Response>();
      const transfer = deferred<typeof blob>();
      const { queue, fetcher, uploader } = harness(() => pending.promise);
      if (stage === "reserving") fetcher.mockReturnValueOnce(pending.promise);
      if (stage === "uploading") uploader.mockReturnValueOnce(transfer.promise);
      queue.select([file(), file()]);
      const running = queue.start();
      await flush();
      await vi.advanceTimersByTimeAsync(UPLOAD_DEADLINES[stage]);
      await running;
      expect(kinds(queue)).toEqual([
        stage === "processing" ? "unknown" : "failed",
        "not_started",
      ]);
      expect(queue.getSnapshot().busy).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
      const calls = fetcher.mock.calls.length;
      pending.resolve(ok());
      transfer.resolve(blob);
      await flush();
      expect(fetcher).toHaveBeenCalledTimes(calls);
    },
  );

  it.each(["success", "failure"])(
    "ignores late SDK %s and progress after an explicit retry",
    async (settlement) => {
      vi.useFakeTimers();
      const old = deferred<typeof blob>(),
        retry = deferred<typeof blob>();
      const { queue, fetcher, uploader } = harness();
      uploader
        .mockReturnValueOnce(old.promise)
        .mockReturnValueOnce(retry.promise);
      queue.select([file(), file()]);
      const first = queue.start();
      await flush();
      const oldProgress = uploader.mock.calls[0][2].onUploadProgress!;
      await vi.advanceTimersByTimeAsync(UPLOAD_DEADLINES.uploading);
      await first;
      const next = queue.start("retry");
      await flush();
      const snapshot = queue.getSnapshot();
      oldProgress({ loaded: 1, total: 1, percentage: 100 });
      if (settlement === "success") old.resolve(blob);
      else old.reject(new Error("late SDK error"));
      await flush();
      expect(queue.getSnapshot()).toBe(snapshot);
      expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
        "/api/uploads",
        "/api/uploads",
      ]);
      retry.resolve(blob);
      await next;
      expect(kinds(queue)).toEqual(["succeeded", "not_started"]);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it.each(["reserving", "uploading", "processing"] as const)(
    "unmount during %s releases rows and prevents subsequent work",
    async (stage) => {
      vi.useFakeTimers();
      const response = deferred<Response>(),
        transfer = deferred<typeof blob>();
      const { queue, fetcher, uploader } = harness(() => response.promise);
      if (stage === "reserving") fetcher.mockReturnValueOnce(response.promise);
      if (stage === "uploading") uploader.mockReturnValueOnce(transfer.promise);
      queue.select([file(), file()]);
      const running = queue.start();
      await flush();
      queue.dispose();
      await running;
      const calls = fetcher.mock.calls.length;
      response.resolve(ok());
      transfer.resolve(blob);
      await flush();
      expect(queue.getSnapshot().items).toEqual([]);
      expect(queue.getSnapshot().busy).toBe(false);
      expect(fetcher).toHaveBeenCalledTimes(calls);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("includes a stalled JSON response body in the processing deadline", async () => {
    vi.useFakeTimers();
    const { queue } = harness(() => new Response(new ReadableStream()));
    queue.select([file()]);
    const running = queue.start();
    await flush();
    await vi.advanceTimersByTimeAsync(UPLOAD_DEADLINES.processing);
    await running;
    expect(kinds(queue)).toEqual(["unknown"]);
    expect(queue.getSnapshot().busy).toBe(false);
  });
});

describe("tournament upload destinations", () => {
  it.each(["reservation", "processing"])(
    "preserves results and blocks all reuse of a rejected context at %s",
    async (stage) => {
      const context = {
        tournamentId: "11111111-1111-4111-8111-111111111111",
        kind: "official" as const,
        playedAt: "2026-10-15",
        blue: { kind: "registered" as const, teamId: "blue", rosterId: "b" },
        red: { kind: "registered" as const, teamId: "red", rosterId: "r" },
      };
      let reservations = 0;
      const error = "공식 경기 날짜가 대회 기간 밖입니다.";
      const fetcher = vi.fn<typeof fetch>(async (url) => {
        if (String(url).endsWith("/uploads")) {
          reservations++;
          if (reservations === 2 && stage === "reservation")
            return Response.json({ error }, { status: 400 });
          return Response.json(binding(reservations));
        }
        return reservations === 2
          ? Response.json(
              { code: "tournament_context_invalid", error },
              { status: 409 },
            )
          : ok();
      });
      const uploader = vi.fn<UploadDependencies["upload"]>(async () => blob);
      const queue = new UploadQueue(
        { fetch: fetcher, upload: uploader },
        { context },
      );
      queue.select([
        file("saved.rofl"),
        file("invalid.rofl"),
        file("waiting.rofl"),
      ]);
      await queue.start();
      expect(kinds(queue)).toEqual(["succeeded", "failed", "not_started"]);
      expect(queue.getSnapshot().contextError).toBe(error);
      expect(queue.getSnapshot().items[1].state).toMatchObject({
        message: error,
        retryable: false,
        contextInvalid: true,
      });
      expect(reservations).toBe(2);
      expect(uploader).toHaveBeenCalledTimes(stage === "reservation" ? 1 : 2);
      const requests = fetcher.mock.calls.length;
      const items = queue.getSnapshot().items;
      for (const mode of ["selected", "retry", "continue"] as const)
        await queue.start(mode);
      queue.select([file("replacement.rofl")]);
      expect(queue.getSnapshot().items).toBe(items);
      queue.clear();
      queue.select([file()]);
      await queue.start();
      expect(queue.getSnapshot().contextError).toBe(error);
      expect(fetcher).toHaveBeenCalledTimes(requests);
    },
  );
  it("binds every reservation to its context and distinguishes private duplicates and classification conflicts", async () => {
    const context = {
      tournamentId: "11111111-1111-4111-8111-111111111111",
      kind: "scrim" as const,
      playedAt: "2026-10-15",
      blue: {
        kind: "registered" as const,
        teamId: "22222222-2222-4222-8222-222222222222",
        rosterId: "33333333-3333-4333-8333-333333333333",
      },
      red: { kind: "scrim_opponent" as const, teamId: null, rosterId: null },
    };
    const outcomes = [
      Response.json({
        uploadId: "one",
        gameId: "tournament-game",
        duplicate: false,
        reviewState: "pending_review",
      }),
      Response.json({ uploadId: "two", duplicate: true }),
      Response.json(
        {
          code: "replay_context_conflict",
          error: "다른 분류의 원본이 있습니다.",
        },
        { status: 409 },
      ),
    ];
    const fetcher = vi.fn<typeof fetch>(async (url) =>
      String(url).endsWith("/uploads")
        ? Response.json(binding(1))
        : outcomes.shift()!,
    );
    const queue = new UploadQueue(
      { fetch: fetcher, upload: async () => blob },
      { context },
    );
    queue.select([file("one.rofl"), file("two.rofl"), file("three.rofl")]);
    await queue.start();
    expect(kinds(queue)).toEqual(["succeeded", "duplicate", "failed"]);
    expect(queue.getSnapshot().items[0].state).toMatchObject({
      gamePath: `/tournaments/${context.tournamentId}/games/tournament-game`,
      reviewState: "pending_review",
    });
    expect(queue.getSnapshot().items[1].state).not.toHaveProperty("gameId");
    expect(queue.getSnapshot().items[2].state).toMatchObject({
      retryable: false,
    });
    for (const [url, options] of fetcher.mock.calls) {
      expect(String(url)).toContain(
        `/api/tournaments/${context.tournamentId}/`,
      );
      if (String(url).endsWith("/uploads"))
        expect(JSON.parse(String(options?.body)).context).toEqual(context);
    }
  });
});
