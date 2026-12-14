import { canManage, canUpload, ROLE_LABELS } from "@/lib/capabilities";
import Link from "next/link";
import { redirect } from "next/navigation";

import { logout } from "@/app/login/actions";
import { getReadSession } from "@/lib/session";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getReadSession();
  if (!session) redirect("/login");
  const isAdmin = canManage(session.role);
  const roleLabel = ROLE_LABELS[session.role];
  return (
    <div className="app-shell">
      <header className="nav">
        <div className="nav-toolbar">
          <Link href="/" className="nav-home">
            전적 검색
          </Link>
          <nav className="nav-links" aria-label="주 메뉴">
            {canUpload(session.role) ? (
              <Link href="/upload">업로드</Link>
            ) : null}
            <Link href="/games">게임</Link>
            <Link href="/members">모임원</Link>
            {isAdmin ? <Link href="/admin">관리</Link> : null}
            {isAdmin ? <Link href="/admin/users">사용자 권한</Link> : null}
          </nav>
          <form action={logout} className="nav-account">
            <span className="nav-role">{roleLabel}</span>
            <button type="submit" className="nav-logout">
              로그아웃
            </button>
          </form>
        </div>
      </header>
      <main className="app-main">{children}</main>
    </div>
  );
}
