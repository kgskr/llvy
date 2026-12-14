import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { UploadState } from "./upload-file";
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

function render(states: UploadState[], busy = false) {
  fixture.snapshot = {
    items: states.map((state, index) => ({
      id: String(index),
      file: new File(["replay"], `match-${index}.rofl`),
      state,
    })),
    busy,
    notice: "",
  };
  return renderToStaticMarkup(<UploadForm />);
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

  it("opens uncertain-result verification in a new tab and excludes it from retry", () => {
    const html = render([
      { kind: "unknown", message: "저장 여부를 확인할 수 없습니다." },
    ]);
    expect(html).toContain("업로드 횟수 제한이 없습니다.");
    expect(html).not.toContain("예약 횟수");
    const limited = renderToStaticMarkup(<UploadForm quotaEnabled />);
    expect(limited).toContain("계정당 60회");
    expect(limited).toContain("서비스 전체 200회");
    const link = html.match(/<a[^>]*href="\/games"[^>]*>/)?.[0];
    expect(link).toContain('target="_blank"');
    expect(link).toContain('rel="noopener noreferrer"');
    expect(html).toContain("등록되지 않은 파일만 다시 선택하세요.");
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
