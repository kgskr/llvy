import { canManage } from "@/lib/capabilities";
import Link from "next/link";
import { redirect } from "next/navigation";

import {
  countMembers,
  countGuestAccounts,
  listGuestAccounts,
  countUnlinkedAccounts,
  listMemberOptions,
  listMembersWithAccounts,
  listUnlinkedAccounts,
} from "@/lib/members";
import { riotId } from "@/lib/format";
import { getReadSession } from "@/lib/session";

import {
  AdminFeedbackProvider,
  DeleteMemberForm,
  LinkAccountForm,
  MemberForm,
  UnlinkAccountForm,
} from "./forms";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 10;

function clampedPage(
  value: string | string[] | undefined,
  total: number,
): number {
  const parsed =
    typeof value === "string" && /^[1-9]\d*$/.test(value) ? Number(value) : 1;
  const requested = Number.isSafeInteger(parsed) ? parsed : 1;
  return Math.min(requested, Math.max(1, Math.ceil(total / PAGE_SIZE)));
}

function Pagination({
  kind,
  page,
  total,
  memberPage,
  accountPage,
  guestPage,
}: {
  kind: "members" | "accounts" | "guests";
  guestPage: number;
  page: number;
  total: number;
  memberPage: number;
  accountPage: number;
}) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  function href(nextPage: number) {
    const nextMemberPage = kind === "members" ? nextPage : memberPage;
    const nextAccountPage = kind === "accounts" ? nextPage : accountPage;
    const nextGuestPage = kind === "guests" ? nextPage : guestPage;
    return `/admin?memberPage=${nextMemberPage}&accountPage=${nextAccountPage}${nextGuestPage > 1 ? "&guestPage=" + nextGuestPage : ""}`;
  }
  return (
    <nav
      className="link-form"
      aria-label={
        kind === "members"
          ? "모임원 페이지"
          : kind === "guests"
            ? "게스트 계정 페이지"
            : "미연결 계정 페이지"
      }
    >
      {page > 1 ? (
        <Link href={href(page - 1)} className="button button-secondary">
          이전
        </Link>
      ) : null}
      <span>
        {page} / {pages}페이지 · 총 {total}
        {kind === "members" ? "명" : "개"}
      </span>
      {page < pages ? (
        <Link href={href(page + 1)} className="button button-secondary">
          다음
        </Link>
      ) : null}
    </nav>
  );
}

export default async function AdminPage({
  searchParams = Promise.resolve({}),
}: {
  searchParams?: Promise<{
    memberPage?: string | string[];
    guestPage?: string | string[];
    accountPage?: string | string[];
  }>;
} = {}) {
  const session = await getReadSession();
  if (!session) redirect("/login?redirectTo=%2Fadmin");
  if (!canManage(session.role)) redirect("/members");

  const [params, memberTotal, accountTotal, guestTotal, memberOptions] =
    await Promise.all([
      searchParams,
      countMembers(),
      countUnlinkedAccounts(),
      countGuestAccounts(),
      listMemberOptions(),
    ]);
  const memberPage = clampedPage(params.memberPage, memberTotal);
  const accountPage = clampedPage(params.accountPage, accountTotal);
  const guestPage = clampedPage(params.guestPage, guestTotal);
  const [members, unlinked, guests] = await Promise.all([
    listMembersWithAccounts(PAGE_SIZE, (memberPage - 1) * PAGE_SIZE),
    listUnlinkedAccounts(PAGE_SIZE, (accountPage - 1) * PAGE_SIZE),
    listGuestAccounts((guestPage - 1) * PAGE_SIZE),
  ]);
  const currentYear = new Date().getFullYear();

  return (
    <div className="stack">
      <div className="page-heading">
        <h1>관리</h1>
        {canManage(session.role) ? (
          <div className="link-form">
            <Link href="/admin/users" className="button button-secondary">
              사용자 권한
            </Link>
            {session.role === "owner" ? (
              <Link href="/admin/audit" className="button button-secondary">
                감사로그
              </Link>
            ) : null}
          </div>
        ) : null}
      </div>
      <AdminFeedbackProvider>
        <section className="card stack">
          <h2>모임원 추가</h2>
          <MemberForm currentYear={currentYear} />
        </section>

        <section className="card stack">
          <h2>모임원 ({memberTotal}명)</h2>
          {members.length === 0 ? (
            <p className="muted">아직 등록된 모임원이 없습니다.</p>
          ) : (
            <div className="table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>이름</th>
                    <th>생년</th>
                    <th>연결된 라이엇 계정</th>
                    <th>정보 수정</th>
                    <th>삭제</th>
                  </tr>
                </thead>
                <tbody>
                  {members.map((member) => (
                    <tr key={member.id}>
                      <td>
                        <Link href={`/members/${member.id}`}>
                          {member.name}
                        </Link>
                      </td>
                      <td>{member.birthYear ?? "-"}</td>
                      <td>
                        {member.accounts.length === 0 ? (
                          <span className="muted">없음</span>
                        ) : (
                          <ul className="account-list">
                            {member.accounts.map((account) => (
                              <li key={account.id}>
                                {riotId(account.gameName, account.tagLine)}
                                <UnlinkAccountForm
                                  accountId={account.id}
                                  accountName={riotId(
                                    account.gameName,
                                    account.tagLine,
                                  )}
                                />
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td>
                        <details>
                          <summary>수정</summary>
                          <MemberForm
                            member={member}
                            currentYear={currentYear}
                          />
                        </details>
                      </td>
                      <td>
                        <details>
                          <summary>삭제</summary>
                          <DeleteMemberForm
                            memberId={member.id}
                            memberName={member.name}
                          />
                        </details>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            kind="members"
            page={memberPage}
            total={memberTotal}
            memberPage={memberPage}
            guestPage={guestPage}
            accountPage={accountPage}
          />
        </section>

        {(["accounts", "guests"] as const).map((kind) => {
          const guest = kind === "guests";
          const accounts = guest ? guests : unlinked;
          const total = guest ? guestTotal : accountTotal;
          const label = guest ? "게스트" : "미연결";
          return (
            <section key={kind} className="card stack">
              <h2>
                {label} 라이엇 계정 ({total}개)
              </h2>
              <p className="muted">
                {guest
                  ? "게스트는 경기에서 롤 닉네임으로 표시됩니다. 모임원으로 연결하면 과거 전적도 반영됩니다. 게임 수는 제외된 경기를 빼고 집계합니다."
                  : "제외되지 않은 게임에 참여한 계정과 해당 게임 수입니다. 모임원으로 연결하거나 일회성 참가자는 게스트로 등록하세요."}
              </p>
              {accounts.length === 0 ? (
                <p className="muted">{label} 계정이 없습니다.</p>
              ) : (
                <div className="table-scroll">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>라이엇 아이디</th>
                        <th>게임 수</th>
                        <th>{guest ? "등록 변경" : "모임원에 연결"}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {accounts.map((account) => (
                        <tr key={account.id}>
                          <td>{riotId(account.gameName, account.tagLine)}</td>
                          <td>{account.gameCount}</td>
                          <td>
                            <LinkAccountForm
                              accountId={account.id}
                              accountName={riotId(
                                account.gameName,
                                account.tagLine,
                              )}
                              members={memberOptions}
                              guest={guest}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <Pagination
                kind={kind}
                page={guest ? guestPage : accountPage}
                total={total}
                memberPage={memberPage}
                accountPage={accountPage}
                guestPage={guestPage}
              />
            </section>
          );
        })}
      </AdminFeedbackProvider>
    </div>
  );
}
