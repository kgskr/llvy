import Link from "next/link";
export function TournamentPagination({
  page,
  pageCount,
  href,
}: {
  page: number;
  pageCount: number;
  href: string;
}) {
  const separator = href.includes("?") ? "&" : "?";
  return (
    <nav className="pagination" aria-label="페이지 이동">
      {page > 1 && (
        <Link href={`${href}${separator}page=${page - 1}`}>이전</Link>
      )}
      <span>
        {page} / {pageCount}
      </span>
      {page < pageCount && (
        <Link href={`${href}${separator}page=${page + 1}`}>다음</Link>
      )}
    </nav>
  );
}
export function RosterTable({
  players,
  captainPosition,
}: {
  players: {
    id: string;
    position: string;
    memberId: string | null;
    memberName: string;
    comment?: string | null;
  }[];
  captainPosition: string;
}) {
  const privateComments = players.some((p) => Object.hasOwn(p, "comment"));
  return (
    <div className="table-scroll">
      <table className="table">
        <thead>
          <tr>
            <th>포지션</th>
            <th>모임원</th>
            {privateComments && <th>관리용 코멘트</th>}
          </tr>
        </thead>
        <tbody>
          {players.map((p) => (
            <tr key={p.id}>
              <td>{p.position}</td>
              <td>
                {p.memberId ? (
                  <Link href={`/members/${p.memberId}`}>{p.memberName}</Link>
                ) : (
                  <>
                    {p.memberName}{" "}
                    <span className="muted">(삭제된 모임원)</span>
                  </>
                )}
                {captainPosition === p.position && (
                  <span className="badge">팀장</span>
                )}
              </td>
              {privateComments && (
                <td className="tournament-comment">{p.comment ?? "—"}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
