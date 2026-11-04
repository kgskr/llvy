import { MAX_UPLOAD_BYTES } from "@/lib/limits";

import {
  uploadFile,
  type UploadDependencies,
  type UploadState,
  type UploadTarget,
} from "./upload-file";

export const MAX_UPLOAD_FILES = 10;
export type UploadItem = { id: string; file: File; state: UploadState };
export type QueueSnapshot = {
  items: UploadItem[];
  busy: boolean;
  notice: string;
  contextError?: string;
};
export type RunMode = "selected" | "retry" | "continue";

function validation(file: File): string | null {
  if (!file.name.toLowerCase().endsWith(".rofl"))
    return ".rofl 파일만 업로드할 수 있습니다.";
  if (file.size === 0) return "빈 파일은 업로드할 수 없습니다.";
  if (file.size > MAX_UPLOAD_BYTES)
    return "파일당 최대 64MiB까지 업로드할 수 있습니다.";
  return null;
}

export function eligible(state: UploadState, mode: RunMode): boolean {
  return mode === "selected"
    ? state.kind === "queued"
    : mode === "continue"
      ? state.kind === "not_started"
      : state.kind === "failed" && state.retryable;
}

export function summarize(items: UploadItem[]): string {
  const count = (kind: UploadState["kind"]) =>
    items.filter((item) => item.state.kind === kind).length;
  const saved = count("succeeded"),
    duplicate = count("duplicate"),
    failed = count("failed"),
    unknown = count("unknown");
  return `처리 ${saved + duplicate + failed + unknown}/${items.length} · 저장 ${saved} · 중복 ${duplicate} · 실패 ${failed} · 결과 확인 필요 ${unknown} · 업로드하지 않음 ${count("not_started")}`;
}

export class UploadQueue {
  private snapshot: QueueSnapshot = { items: [], busy: false, notice: "" };
  private listeners = new Set<() => void>();
  private run: AbortController | null = null;
  private nextId = 0;

  constructor(
    private dependencies?: UploadDependencies,
    private target?: UploadTarget,
  ) {}

  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(patch: Partial<QueueSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }
  select(files: File[]) {
    if (this.snapshot.busy || this.snapshot.contextError || files.length === 0)
      return;
    if (files.length > MAX_UPLOAD_FILES) {
      this.publish({
        notice:
          "한 번에 최대 10개까지 선택할 수 있습니다. 기존 목록을 유지합니다.",
      });
      return;
    }
    this.publish({
      items: files.map((file) => {
        const error = validation(file);
        return {
          id: String(++this.nextId),
          file,
          state: error
            ? { kind: "failed", message: error, retryable: false }
            : { kind: "queued" },
        };
      }),
      notice: `${files.length}개 파일을 선택했습니다. 이전 목록과 결과는 새 선택으로 교체되었습니다.`,
    });
  }
  remove(id: string) {
    if (!this.snapshot.busy)
      this.publish({
        items: this.snapshot.items.filter((item) => item.id !== id),
        notice: "파일을 목록에서 제거했습니다.",
      });
  }
  clear() {
    if (!this.snapshot.busy)
      this.publish({ items: [], notice: "목록을 비웠습니다." });
  }
  dispose() {
    const previous = this.run;
    this.run = null;
    previous?.abort();
    this.publish({ items: [], busy: false, notice: "" });
  }
  async start(mode: RunMode = "selected"): Promise<void> {
    // This lock is synchronous, before React can render a disabled button.
    if (this.run || this.snapshot.contextError) return;
    const ids = this.snapshot.items
      .filter((item) => eligible(item.state, mode))
      .map((item) => item.id);
    if (!ids.length) return;
    const run = new AbortController();
    this.run = run;
    this.publish({ busy: true, notice: "선택한 순서대로 파일을 처리합니다." });
    const active = () => this.run === run && !run.signal.aborted;
    const update = (id: string, state: UploadState) => {
      if (active())
        this.publish({
          items: this.snapshot.items.map((item) =>
            item.id === id ? { ...item, state } : item,
          ),
        });
    };
    try {
      for (let index = 0; index < ids.length; index++) {
        if (!active()) return;
        const item = this.snapshot.items.find((row) => row.id === ids[index]);
        if (!item) return;
        const outcome = await uploadFile(
          item.file,
          run.signal,
          (state) => update(item.id, state),
          this.dependencies,
          this.target,
        );
        if (!active()) return;
        update(item.id, outcome.state);
        if (outcome.stop) {
          if (outcome.state.kind === "failed" && outcome.state.contextInvalid)
            this.publish({ contextError: outcome.state.message });
          for (const id of ids.slice(index + 1)) {
            const waiting = this.snapshot.items.find((row) => row.id === id);
            // A retry/continuation must not erase results from earlier runs.
            if (waiting?.state.kind === "queued")
              update(id, {
                kind: "not_started",
                message: "앞선 파일에서 업로드가 중단되어 실행하지 않았습니다.",
              });
          }
          this.publish({
            notice:
              "업로드가 중단되었습니다. 파일별 결과와 중단 사유를 확인하세요.",
          });
          return;
        }
      }
      if (active())
        this.publish({
          notice: "이번 업로드가 끝났습니다. 파일별 결과를 확인하세요.",
        });
    } finally {
      if (this.run === run) {
        this.run = null;
        this.publish({ busy: false });
      }
    }
  }
}
