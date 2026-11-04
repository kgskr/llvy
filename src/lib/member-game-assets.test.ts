import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { memberGameFixture } from "@/test/member-history";
const mocks = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("./game-assets", () => ({ resolveGameAssets: mocks.resolve }));
import { resolveMemberGameAssets } from "./member-game-assets";

beforeEach(() => {
  mocks.resolve
    .mockReset()
    .mockResolvedValue({ champions: new Map(), items: new Map() });
});
afterEach(() => vi.useRealTimers());

it("groups requests by version, deduplicates requested assets and skips empty pages", async () => {
  expect((await resolveMemberGameAssets([])).size).toBe(0);
  expect(mocks.resolve).not.toHaveBeenCalled();
  const games = [
    memberGameFixture(),
    memberGameFixture(),
    memberGameFixture({ gameVersion: null }),
  ];
  expect((await resolveMemberGameAssets(games)).size).toBe(2);
  expect(mocks.resolve).toHaveBeenCalledTimes(2);
  const [version, champions, items] = mocks.resolve.mock.calls[0];
  expect(version).toBe("16.19.1.1");
  expect(champions).toHaveLength(10);
  expect(champions).toContain("Ahri");
  expect(items).toEqual(games[0].items);
});

it("bounds parallel catalogs while retaining all versions on an old mixed page", async () => {
  let active = 0;
  let peak = 0;
  mocks.resolve.mockImplementation(async () => {
    active++;
    peak = Math.max(peak, active);
    await Promise.resolve();
    active--;
    return { champions: new Map(), items: new Map() };
  });
  const games = Array.from({ length: 25 }, (_, index) =>
    memberGameFixture({ gameVersion: `16.${index + 1}.1` }),
  );
  expect((await resolveMemberGameAssets(games)).size).toBe(25);
  expect(peak).toBeLessThanOrEqual(8);
});

it("returns a 25-patch outage within one page deadline and ignores late results", async () => {
  vi.useFakeTimers();
  const release: ((value: {
    champions: Map<string, { name: string; iconUrl: string }>;
    items: Map<number, { name: string; iconUrl: string }>;
  }) => void)[] = [];
  mocks.resolve.mockImplementation(
    () => new Promise((resolve) => release.push(resolve)),
  );
  const games = Array.from({ length: 25 }, (_, index) =>
    memberGameFixture({ gameVersion: `16.${index + 1}.1` }),
  );
  let finished = false;
  const pending = resolveMemberGameAssets(games).then((result) => {
    finished = true;
    return result;
  });
  await vi.advanceTimersByTimeAsync(1_999);
  expect(finished).toBe(false);
  expect(mocks.resolve).toHaveBeenCalledTimes(8);
  await vi.advanceTimersByTimeAsync(1);
  const result = await pending;
  expect(result.size).toBe(25);
  const snapshot = [...result];
  expect(snapshot.every(([, value]) => value.champions.size === 0)).toBe(true);
  for (const resolve of release)
    resolve({
      champions: new Map([["Ahri", { name: "아리", iconUrl: "icon.png" }]]),
      items: new Map(),
    });
  await vi.advanceTimersByTimeAsync(5_000);
  expect([...result]).toEqual(snapshot);
  expect(mocks.resolve).toHaveBeenCalledTimes(8);
  expect(vi.getTimerCount()).toBe(0);
});

it("preserves completed groups across batches without extending the page deadline", async () => {
  vi.useFakeTimers();
  let calls = 0;
  const assets = {
    champions: new Map([["Ahri", { name: "아리", iconUrl: "icon.png" }]]),
    items: new Map(),
  };
  mocks.resolve.mockImplementation(() => {
    const index = calls++;
    if (index < 8)
      return new Promise((resolve) => setTimeout(() => resolve(assets), 1_000));
    if (index < 10) return Promise.resolve(assets);
    return new Promise(() => {});
  });
  const games = Array.from({ length: 25 }, (_, index) =>
    memberGameFixture({ gameVersion: `16.${index + 1}.1` }),
  );
  const pending = resolveMemberGameAssets(games);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(mocks.resolve).toHaveBeenCalledTimes(16);
  await vi.advanceTimersByTimeAsync(1_000);
  const result = await pending;
  expect(result.size).toBe(25);
  expect([...result.values()].filter((r) => r.champions.size > 0)).toHaveLength(
    10,
  );
  expect(mocks.resolve).toHaveBeenCalledTimes(16);
  expect(vi.getTimerCount()).toBe(0);
});
