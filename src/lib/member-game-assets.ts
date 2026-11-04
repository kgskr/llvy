import "server-only";

import { resolveGameAssets } from "./game-assets";
import type { MemberHistoryGame } from "./member-history";

const PAGE_ASSET_DEADLINE_MS = 2_000;

export async function resolveMemberGameAssets(games: MemberHistoryGame[]) {
  const groups = new Map<string | null, MemberHistoryGame[]>();
  for (const game of games) {
    const version = game.gameVersion ?? null;
    const group = groups.get(version) ?? [];
    group.push(game);
    groups.set(version, group);
  }
  const entries = [...groups];
  const result = new Map<
    string | null,
    Awaited<ReturnType<typeof resolveGameAssets>>
  >();
  for (const [version] of entries)
    result.set(version, { champions: new Map(), items: new Map() });
  if (!entries.length) return result;

  const deadline = Date.now() + PAGE_ASSET_DEADLINE_MS;
  let accepting = true;
  const active = () => accepting && Date.now() < deadline;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      accepting = false;
      resolve();
    }, PAGE_ASSET_DEADLINE_MS);
  });
  const load = async () => {
    // Bound concurrency and the whole page, not each sequential batch's wait.
    for (let start = 0; start < entries.length && active(); start += 8) {
      await Promise.all(
        entries.slice(start, start + 8).map(async ([version, group]) => {
          const champions = new Set<string>();
          const items = new Set<number | null>();
          for (const game of group) {
            if (game.champion) champions.add(game.champion);
            for (const player of game.participants ?? []) {
              if (player.champion) champions.add(player.champion);
            }
            for (const id of game.items ?? []) items.add(id);
          }
          const assets = await resolveGameAssets(
            version,
            [...champions],
            [...items],
          );
          if (active()) result.set(version, assets);
        }),
      );
    }
  };
  try {
    await Promise.race([load(), expired]);
  } finally {
    // Shared catalog loads may finish later for another caller or their cache.
    // They must never mutate the map this caller has already received.
    accepting = false;
    clearTimeout(timer);
  }
  return result;
}
