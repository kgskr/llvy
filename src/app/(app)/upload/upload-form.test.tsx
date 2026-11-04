import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { UploadState, UploadTarget } from "./upload-file";
import type { QueueSnapshot } from "./upload-queue";

const fixture = vi.hoisted(() => ({
  snapshot: { items: [], busy: false, notice: "" } as QueueSnapshot,
}));

// Supply stable snapshots through the real queue interface without changing
// the client component's public props or mocking React's subscription hooks.
vi.mock("./upload-queue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./upload-queue")>();
  return {
    ...actual,
    UploadQueue: class extends actual.UploadQueue {
      constructor() {
        super();
        this.getSnapshot = () => fixture.snapshot;
      }
    },
  };
});

import UploadForm from "./upload-form";

function render(
  states: UploadState[],
  busy = false,
  target?: UploadTarget,
  contextError?: string,
) {
  fixture.snapshot = {
    items: states.map((state, index) => ({
      id: String(index),
      file: new File(["replay"], `match-${index}.rofl`),
      state,
    })),
    busy,
    notice: "",
    contextError,
  };
  return renderToStaticMarkup(<UploadForm target={target} />);
}
const button = (html: string, label: string) =>
  html.match(new RegExp(`<button[^>]*>${label}</button>`))?.[0];
const failed: UploadState = {
  kind: "failed",
  message: "업로드 실패",
  retryable: true,
};
const waiting: UploadState = {
  kind: "not_started",
  message: "업로드 한도에 도달했습니다.",
};

describe("upload form state presentation", () => {
  it("offers match correction without retry or continuation for rejected context", () => {
    const target: UploadTarget = {
      context: {
        tournamentId: "cup",
        kind: "official",
        playedAt: "2026-10-15",
        blue: { kind: "registered", teamId: "blue", rosterId: "b" },
        red: { kind: "registered", teamId: "red", rosterId: "r" },
      },
    };
    const error = "공식 경기 날짜가 대회 기간 밖입니다.";
    const html = render(
      [
        {
          kind: "succeeded",
          gameId: "saved",
          gamePath: "/tournaments/cup/games/saved",
        },
        {
          kind: "failed",
          message: error,
          retryable: false,
          contextInvalid: true,
        },
        waiting,
      ],
      false,
      target,
      error,
    );
    expect(html).toContain(error);
    expect(html).toContain('href="/tournaments/cup/upload">경기 정보 수정</a>');
    expect(html).toContain('href="/tournaments/cup/games/saved"');
    expect(html).toContain("경기 정보 확인 필요");
    expect(button(html, "실패 파일 재시도")).toBeUndefined();
    expect(button(html, "남은 파일 계속")).toBeUndefined();
    expect(html.match(/<input[^>]*type="file"[^>]*>/)?.[0]).toContain(
      "disabled",
    );
  });
  it.each([37, 100])(
    "shows %s percent outside the live region without announcing a saved result",
    (progress) => {
      const html = render([{ kind: "uploading", progress }], true);
      const live = html.match(/<div role="status"[^>]*>(.*?)<\/div>/)?.[0];
      expect(live).toContain('aria-live="polite"');
      expect(live).toContain("match-0.rofl: 업로드 중");
      expect(live).toContain("처리 0/1 · 저장 0");
      expect(live).not.toContain("%");
      expect(live).not.toContain("<progress");
      expect(html).toContain(`<progress max="100" value="${progress}"`);
      expect(html).toContain(`${progress}%</span>`);
      expect(html).not.toContain("저장 완료");
    },
  );

  it("keeps processing distinct from a confirmed saved result", () => {
    const html = render([{ kind: "processing" }], true);
    expect(html).toContain("파싱 및 저장 중");
    expect(html).toContain("처리 0/1 · 저장 0");
    expect(html).not.toContain("게임 보기");
  });

  it.each([true, false])(
    "shows the re-login link and loss warning only for a login failure (%s)",
    (login) => {
      const html = render([{ ...failed, login }]);
      if (login) {
        expect(html).toContain('href="/login?redirectTo=%2Fupload"');
        expect(html).toContain(
          "선택 목록과 결과는 사라집니다. 먼저 완료된 결과를 확인하세요.",
        );
      } else {
        expect(html).not.toContain('href="/login');
      }
    },
  );

  it.each(["official", "scrim"] as const)(
    "returns an expired %s upload to its tournament after login",
    (kind) => {
      const html = render([{ ...failed, login: true }], false, {
        context: {
          tournamentId: "b13e8502-0c37-4b49-9f68-679c074f3103",
          kind,
          playedAt: "2026-11-01",
          blue: {
            kind: "registered",
            teamId: "29eeae69-0171-426f-8bbb-03c741bd1253",
            rosterId: "7c04cc78-dfa3-4ead-a598-4d6db7d39dfb",
          },
          red: {
            kind: "registered",
            teamId: "fd460bd6-be3b-473c-a8bf-d73eaf232220",
            rosterId: "873ebff5-ef54-4149-b8dc-97602025d488",
          },
        },
      });
      const href = html.match(/href="([^"]+)"[^>]*>다시 로그인<\/a>/)?.[1];
      expect(href).toBeDefined();
      const login = new URL(href!, "https://llvy.invalid");
      expect(login.pathname).toBe("/login");
      expect(login.searchParams.get("redirectTo")).toBe(
        "/tournaments/b13e8502-0c37-4b49-9f68-679c074f3103/upload",
      );
    },
  );

  it("opens uncertain-result verification in a new tab and excludes it from retry", () => {
    const html = render([
      { kind: "unknown", message: "저장 여부를 확인할 수 없습니다." },
    ]);
    const link = html.match(/<a[^>]*href="\/games"[^>]*>/)?.[0];
    expect(link).toContain('target="_blank"');
    expect(link).toContain('rel="noopener noreferrer"');
    expect(html).toContain(
      "확인 후 다시 선택하면 예약 횟수가 추가로 사용될 수 있습니다.",
    );
    expect(button(html, "실패 파일 재시도")).toBeUndefined();
    expect(button(html, "남은 파일 계속")).toBeUndefined();
  });

  it("offers retry and continuation only for their respective recoverable states", () => {
    const retry = render([failed]);
    expect(button(retry, "실패 파일 재시도")).toContain('type="button"');
    expect(button(retry, "실패 파일 재시도")).not.toContain("disabled");
    expect(button(retry, "남은 파일 계속")).toBeUndefined();
    const continuation = render([waiting]);
    expect(button(continuation, "남은 파일 계속")).toContain('type="button"');
    expect(button(continuation, "남은 파일 계속")).not.toContain("disabled");
    expect(button(continuation, "실패 파일 재시도")).toBeUndefined();
    const complete = render([
      { ...failed, retryable: false },
      { kind: "succeeded", gameId: "saved" },
      { kind: "duplicate", gameId: "existing" },
    ]);
    expect(button(complete, "실패 파일 재시도")).toBeUndefined();
    expect(button(complete, "남은 파일 계속")).toBeUndefined();
    expect(button(complete, "선택한 파일 업로드")).toContain('disabled=""');
  });

  it("disables selection and all competing actions while a file is active", () => {
    const html = render(
      [{ kind: "uploading", progress: 1 }, failed, waiting],
      true,
    );
    expect(html.match(/<input[^>]*type="file"[^>]*>/)?.[0]).toContain(
      'disabled=""',
    );
    for (const label of ["실패 파일 재시도", "남은 파일 계속", "목록 비우기"]) {
      expect(button(html, label)).toContain('type="button"');
      expect(button(html, label)).toContain('disabled=""');
    }
    expect(button(html, "처리 중…")).toContain('disabled=""');
    expect(button(html, "제거")).toContain('disabled=""');
  });
});
