import "server-only";

import { asc, eq, sql } from "drizzle-orm";

import { db } from "@/db";
import { members, riotAccounts } from "@/db/schema";

export type MemberWithAccounts = {
  id: string;
  name: string;
  birthYear: number | null;
  accounts: { id: string; gameName: string; tagLine: string }[];
};

export type UnlinkedAccount = {
  id: string;
  gameName: string;
  tagLine: string;
  gameCount: number;
  inhouseCount: number;
  officialCount: number;
  scrimCount: number;
};

/** All members with their linked Riot accounts, ordered by name. */
export async function listMembersWithAccounts(
  limit?: number,
  offset = 0,
): Promise<MemberWithAccounts[]> {
  const selection = db
    .select()
    .from(members)
    .orderBy(asc(members.name), asc(members.id))
    .$dynamic();
  if (limit !== undefined)
    selection
      .limit(
        Number.isSafeInteger(limit) ? Math.min(100, Math.max(1, limit)) : 10,
      )
      .offset(Number.isSafeInteger(offset) ? Math.max(0, offset) : 0);
  const memberPage = selection.as("member_page");
  const rows = await db
    .select({
      id: memberPage.id,
      name: memberPage.name,
      birthYear: memberPage.birthYear,
      accountId: riotAccounts.id,
      gameName: riotAccounts.gameName,
      tagLine: riotAccounts.tagLine,
    })
    .from(memberPage)
    .leftJoin(riotAccounts, eq(riotAccounts.memberId, memberPage.id))
    .orderBy(
      asc(memberPage.name),
      asc(memberPage.id),
      asc(riotAccounts.gameName),
      asc(riotAccounts.id),
    );

  const byMember = new Map<string, MemberWithAccounts>();
  for (const row of rows) {
    let member = byMember.get(row.id);
    if (!member) {
      member = {
        id: row.id,
        name: row.name,
        birthYear: row.birthYear,
        accounts: [],
      };
      byMember.set(row.id, member);
    }
    if (row.accountId && row.gameName !== null) {
      member.accounts.push({
        id: row.accountId,
        gameName: row.gameName,
        tagLine: row.tagLine ?? "",
      });
    }
  }
  return [...byMember.values()];
}

/** Riot accounts not yet linked to a member, with how many games they appear in. */
export async function listUnlinkedAccounts(
  limit?: number,
  offset = 0,
): Promise<UnlinkedAccount[]> {
  const pagination =
    limit === undefined
      ? sql``
      : sql`limit ${Number.isSafeInteger(limit) ? Math.min(100, Math.max(1, limit)) : 10} offset ${Number.isSafeInteger(offset) ? Math.max(0, offset) : 0}`;
  const result = await db.execute(sql`
    with appearances as (
      select p.riot_account_id as account_id, 'inhouse' as kind from game_participants p join games g on g.id=p.game_id where g.excluded_at is null
      union all
      select p.riot_account_id, g.kind from tournament_game_participants p join tournament_games g on g.id=p.game_id where g.excluded_at is null
    )
    select a.id, a.game_name as "gameName", a.tag_line as "tagLine", count(*)::int as "gameCount",
      count(*) filter (where p.kind='inhouse')::int as "inhouseCount",
      count(*) filter (where p.kind='official')::int as "officialCount",
      count(*) filter (where p.kind='scrim')::int as "scrimCount"
    from riot_accounts a join appearances p on p.account_id=a.id
    where a.member_id is null group by a.id order by count(*) desc, a.game_name, a.id ${pagination}`);
  return result.rows as UnlinkedAccount[];
}

export async function countMembers(): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(members);
  return row.total;
}

export async function listMemberOptions(): Promise<
  { id: string; name: string }[]
> {
  return db
    .select({ id: members.id, name: members.name })
    .from(members)
    .orderBy(asc(members.name), asc(members.id));
}

export async function countUnlinkedAccounts(): Promise<number> {
  const result = await db.execute(sql`
    select count(*)::int as total from riot_accounts a where a.member_id is null and (
      exists (select 1 from game_participants p join games g on g.id=p.game_id where p.riot_account_id=a.id and g.excluded_at is null)
      or exists (select 1 from tournament_game_participants p join tournament_games g on g.id=p.game_id where p.riot_account_id=a.id and g.excluded_at is null))`);
  return Number(result.rows[0]?.total ?? 0);
}
