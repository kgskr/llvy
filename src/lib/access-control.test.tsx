import { createHash, randomUUID } from "node:crypto";

import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  token: undefined as string | undefined,
  setCookie: vi.fn(),
  revalidatePath: vi.fn(),
  throttle: vi.fn(),
  createMember: vi.fn(),
  updateMember: vi.fn(),
  linkAccount: vi.fn(),
  unlinkAccount: vi.fn(),
  deleteMember: vi.fn(),
  listMembers: vi.fn(),
  listGuests: vi.fn(),
  countGuests: vi.fn(),
  listUnlinked: vi.fn(),
  countMembers: vi.fn(),
  countUnlinkedAccounts: vi.fn(),
  listMemberOptions: vi.fn(),
  getMemberHistory: vi.fn(),
  deleteGame: vi.fn(),
  setGameExcluded: vi.fn(),
  setGamePlayedAt: vi.fn(),
  setGameComment: vi.fn(),
  getGameDetail: vi.fn(),
  countGames: vi.fn(),
  listGames: vi.fn(),
  createPendingUpload: vi.fn(),
  recordAudit: vi.fn(),
  listAuditLogs: vi.fn(),
  adminActive: true,
  actors: new Map<string, import("./auth").Actor>(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "replay_session" && mocks.token
        ? { value: mocks.token }
        : undefined,
    set: mocks.setCookie,
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({
  redirect: (destination: string) => {
    throw new Error(`redirect:${destination}`);
  },
  notFound: () => {
    throw new Error("notFound");
  },
}));
vi.mock("@/lib/login-throttle", () => ({ checkLoginThrottle: mocks.throttle }));
vi.mock("@/lib/member-mutations", () => ({
  createMember: mocks.createMember,
  updateMember: mocks.updateMember,
  linkAccount: mocks.linkAccount,
  unlinkAccount: mocks.unlinkAccount,
  deleteMember: mocks.deleteMember,
  ActiveAdministratorError: class ActiveAdministratorError extends Error {},
}));
vi.mock("@/lib/members", () => ({
  listMembersWithAccounts: mocks.listMembers,
  listGuestAccounts: mocks.listGuests,
  countGuestAccounts: mocks.countGuests,
  listUnlinkedAccounts: mocks.listUnlinked,
  countMembers: mocks.countMembers,
  countUnlinkedAccounts: mocks.countUnlinkedAccounts,
  listMemberOptions: mocks.listMemberOptions,
}));
vi.mock("@/lib/game-mutations", () => ({
  deleteGame: mocks.deleteGame,
  setGameExcluded: mocks.setGameExcluded,
  setGamePlayedAt: mocks.setGamePlayedAt,
  setGameComment: mocks.setGameComment,
}));
vi.mock("@/lib/games", () => ({
  getGameDetail: mocks.getGameDetail,
  countGames: mocks.countGames,
  listGames: mocks.listGames,
  listGamesWithParticipants: mocks.listGames,
}));
vi.mock("@/lib/member-history", () => ({
  getMemberHistory: mocks.getMemberHistory,
  getMemberAccounts: async (id: string) =>
    (await mocks.getMemberHistory(id)).accounts,
  getMemberHistoryPage: async (id: string) =>
    (await mocks.getMemberHistory(id)).games,
  getMemberHistoryAggregates: async (id: string) => {
    const { stats, championStats, positionStats } =
      await mocks.getMemberHistory(id);
    return { stats, championStats, positionStats };
  },
  getMemberIdentity: async (id: string) =>
    (await mocks.getMemberHistory(id))?.member ?? null,
}));
vi.mock("@/lib/member-relationships", () => ({
  getMemberRelationshipHighlights: async (id: string) =>
    (await mocks.getMemberHistory(id)).relationshipStats,
}));
vi.mock("@/lib/pending-upload-store", () => ({
  createPendingUpload: mocks.createPendingUpload,
  UploadBudgetExceeded: class extends Error {},
}));
vi.mock("@/lib/authority", () => ({
  findSessionActor: async (hash: string) => {
    const actor = mocks.actors.get(hash);
    return actor && (actor.role !== "admin" || mocks.adminActive)
      ? actor
      : null;
  },
}));
vi.mock("@/lib/audit", () => ({
  recordAudit: mocks.recordAudit,
  listAuditLogs: mocks.listAuditLogs,
}));
vi.mock("@/lib/champions", () => ({
  resolveChampionNames: async () => new Map(),
  resolveChampionPortraits: async () =>
    new Map([
      [
        "Ahri",
        "https://ddragon.leagueoflegends.com/cdn/16.19.1/img/champion/Ahri.png",
      ],
    ]),
}));
vi.mock("@/lib/game-assets", () => ({
  resolveGameAssets: async () => ({ champions: new Map(), items: new Map() }),
}));
vi.mock("@/lib/replay-attribution", () => ({
  registeredReplay: async () => false,
}));
vi.mock("@/app/(app)/games/forms", () => ({
  GameFeedbackProvider: ({ children }: { children: React.ReactNode }) =>
    children,
  GameDeleteForm: () => <form data-management="delete" />,
  GameDateForm: () => <form data-management="date" />,
  GameCommentForm: () => <form data-management="comment" />,
  GameVisibilityForm: ({ excluded }: { excluded: boolean }) => (
    <form data-management={excluded ? "restore" : "exclude"} />
  ),
}));
vi.mock("@/app/(app)/admin/forms", () => ({
  AdminFeedbackProvider: ({ children }: { children: React.ReactNode }) =>
    children,
  MemberForm: () => <form data-management="member" />,
  DeleteMemberForm: () => <form data-management="delete-member" />,
  LinkAccountForm: () => <form data-management="link-account" />,
  UnlinkAccountForm: () => <form data-management="unlink-account" />,
}));

import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  createSessionToken,
  randomReference,
} from "./auth";
import {
  assertAdmin,
  ForbiddenError,
  getValidSessionToken,
  hasValidSession,
  UnauthorizedError,
} from "./session";
import { proxy } from "@/proxy";
import { POST as reserveUpload } from "@/app/api/uploads/route";
import {
  createMemberAction,
  updateMemberAction,
  linkAccountAction,
  unlinkAccountAction,
  deleteMemberAction,
} from "@/app/(app)/admin/actions";
import {
  deleteGameAction,
  setGameExcludedAction,
  updateGameDateAction,
  restoreGameDateAction,
  updateGameCommentAction,
} from "@/app/(app)/games/actions";
import AdminPage from "@/app/(app)/admin/page";
import AppLayout from "@/app/(app)/layout";
import GamesPage from "@/app/(app)/games/page";
import GameDetailPage from "@/app/(app)/games/[id]/page";
import MembersPage from "@/app/(app)/members/page";
import MemberHistoryPage from "@/app/(app)/members/[id]/page";

async function sessionToken(role: "viewer" | "uploader" | "admin" | "owner") {
  const reference = randomReference();
  mocks.actors.set(createHash("sha256").update(reference).digest("hex"), {
    role,
    accountId: randomUUID(),
    discordUserId: "111111111111111111",
    sessionId: randomUUID(),
    adminGrantId: role === "admin" ? randomUUID() : null,
    name:
      role === "admin"
        ? "김관리"
        : role === "owner"
          ? "서비스 오너"
          : "일반 사용자",
  });
  return createSessionToken(reference);
}
const GAME_ID = randomUUID();
const MUTATIONS = [
  createMemberAction,
  updateMemberAction,
  linkAccountAction,
  unlinkAccountAction,
  deleteMemberAction,
  setGameExcludedAction,
  updateGameDateAction,
  restoreGameDateAction,
  updateGameCommentAction,
];
const WRITES = [
  mocks.createMember,
  mocks.updateMember,
  mocks.linkAccount,
  mocks.unlinkAccount,
  mocks.deleteMember,
  mocks.setGameExcluded,
  mocks.setGamePlayedAt,
  mocks.setGameComment,
  mocks.revalidatePath,
];

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
}

function mutationForm() {
  return form({
    name: "권한 검증",
    birthYear: "1995",
    memberId: randomUUID(),
    accountId: randomUUID(),
    gameId: GAME_ID,
    excluded: "false", // Restoration always requires management authority.
    playedAt: "2026-10-02",
    comment: "  권한 테스트  ",
    role: "admin",
    confirmed: "yes",
  });
}

const GAME = {
  id: GAME_ID,
  playedAt: "2026-10-02",
  playedAtSource: "file_mtime",
  originalPlayedAt: "2026-10-02",
  originalPlayedAtSource: "file_mtime",
  playedAtOverride: null,
  comment: "공유 코멘트",
  durationMs: 1200000,
  gameVersion: "16.19",
  winningTeam: 100,
  excludedAt: null,
  participants: [],
  participantCount: 10,
};

it.each(["active", "excluded"])(
  "uses ten-game pages with valid navigation for %s records",
  async (view) => {
    mocks.token = await sessionToken("owner");
    mocks.countGames.mockResolvedValue(23);
    let html = renderToStaticMarkup(
      await GamesPage({ searchParams: Promise.resolve({ view, page: "2" }) }),
    );
    expect(mocks.listGames).toHaveBeenLastCalledWith(10, 10, view);
    expect(html).toContain("2 / 3페이지");
    expect(html).toContain(`?view=${view}&amp;page=2`);
    expect(html).toContain(
      view === "excluded" ? "/games?view=excluded&amp;page=3" : "/games?page=3",
    );
    html = renderToStaticMarkup(
      await GamesPage({ searchParams: Promise.resolve({ view, page: "999" }) }),
    );
    expect(mocks.listGames).toHaveBeenLastCalledWith(10, 20, view);
    expect(html).toContain("3 / 3페이지");
    expect(html).not.toContain("다음 →");
  },
);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.token = undefined;
  mocks.adminActive = true;
  mocks.actors.clear();
  vi.stubEnv("DISCORD_GUILD_ID", "222222222222222222");
  vi.stubEnv("DISCORD_OWNER_USER_ID", "111111111111111111");
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("AUTH_SECRET", "independent-server-secret-at-least-32-bytes");
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "vercel_blob_rw_test_secret");
  vi.stubEnv("BLOB_ACCESS", "private");
  mocks.throttle.mockResolvedValue(true);
  mocks.recordAudit.mockResolvedValue(undefined);
  mocks.listAuditLogs.mockResolvedValue([]);
  mocks.createMember.mockResolvedValue(randomUUID());
  for (const write of WRITES.slice(1, -1)) write.mockResolvedValue(true);
  mocks.listMembers.mockResolvedValue([]);
  mocks.listGuests.mockResolvedValue([]);
  mocks.countGuests.mockResolvedValue(0);
  mocks.listUnlinked.mockResolvedValue([]);
  mocks.countMembers.mockResolvedValue(0);
  mocks.countUnlinkedAccounts.mockResolvedValue(0);
  mocks.listMemberOptions.mockResolvedValue([]);
  mocks.getGameDetail.mockResolvedValue(GAME);
  mocks.countGames.mockResolvedValue(1);
  mocks.listGames.mockResolvedValue([GAME]);
  mocks.createPendingUpload.mockResolvedValue({
    uploadId: randomUUID(),
    nonce: "test-nonce",
    pathname: "replays/test.rofl",
  });
});

afterEach(() => vi.unstubAllEnvs());

describe("actual session authorization at mutation entry points", () => {
  it("denies viewer exclusion and deletion before reaching replay storage", async () => {
    mocks.token = await sessionToken("viewer");
    for (const action of [setGameExcludedAction, deleteGameAction]) {
      expect(
        (
          await action(
            null,
            form({ gameId: GAME_ID, excluded: "true", confirm: "delete" }),
          )
        )?.status,
      ).toBe("error");
    }
    expect(mocks.setGameExcluded).not.toHaveBeenCalled();
    expect(mocks.deleteGame).not.toHaveBeenCalled();
  });
  it("blocks viewer direct calls to every management action before any write", async () => {
    mocks.token = await sessionToken("viewer");
    await expect(assertAdmin()).rejects.toBeInstanceOf(ForbiddenError);
    for (const action of MUTATIONS) {
      expect(await action(null, mutationForm())).toEqual({
        status: "error",
        message: "관리자 권한이 필요합니다.",
      });
    }
    for (const write of WRITES) expect(write).not.toHaveBeenCalled();
  });

  it("rejects uploader management actions even with forged form role", async () => {
    mocks.token = await sessionToken("uploader");
    await expect(assertAdmin()).rejects.toBeInstanceOf(ForbiddenError);
    for (const action of MUTATIONS)
      expect((await action(null, mutationForm()))?.status).toBe("error");
    for (const write of WRITES) expect(write).not.toHaveBeenCalled();
  });

  it("rejects viewer upload reservations independently of Proxy", async () => {
    mocks.token = await sessionToken("viewer");
    const response = await reserveUpload(
      new Request("http://localhost/api/uploads", {
        method: "POST",
        body: JSON.stringify({ filename: "match.rofl", role: "owner" }),
      }),
    );
    expect(response.status).toBe(403);
    expect(mocks.createPendingUpload).not.toHaveBeenCalled();
  });

  it("denies revoked administrators before any privileged read or mutation", async () => {
    mocks.token = await sessionToken("admin");
    mocks.adminActive = false;
    expect(await hasValidSession()).toBe(false);
    expect(await getValidSessionToken()).toBeNull();
    await expect(assertAdmin()).rejects.toBeInstanceOf(UnauthorizedError);
    for (const action of MUTATIONS) {
      expect((await action(null, mutationForm()))?.status).toBe("error");
    }
    await expect(AdminPage()).rejects.toThrow(
      "redirect:/login?redirectTo=%2Fadmin",
    );
    expect(mocks.listMembers).not.toHaveBeenCalled();
    expect(mocks.listUnlinked).not.toHaveBeenCalled();
    for (const write of WRITES) expect(write).not.toHaveBeenCalled();
    const response = await reserveUpload(
      new Request("http://localhost/api/uploads", {
        method: "POST",
        body: JSON.stringify({ filename: "match.rofl" }),
      }),
    );
    expect(response.status).toBe(401);
    expect(mocks.createPendingUpload).not.toHaveBeenCalled();
  });

  it.each(["missing", "tampered", "legacy", "expired"])(
    "blocks all management writes for %s sessions",
    async (kind) => {
      const token = await sessionToken("viewer");
      mocks.token =
        kind === "missing"
          ? undefined
          : kind === "tampered"
            ? token.slice(0, -1) + (token.endsWith("A") ? "B" : "A")
            : kind === "legacy"
              ? token.replace("v5.", "v4.")
              : token;
      const clock =
        kind === "expired"
          ? vi
              .spyOn(Date, "now")
              .mockReturnValue(
                Date.now() + (SESSION_MAX_AGE_SECONDS + 1) * 1000,
              )
          : null;
      try {
        await expect(assertAdmin()).rejects.toBeInstanceOf(UnauthorizedError);
        for (const action of MUTATIONS) {
          const result = await action(null, mutationForm());
          expect(result?.status).toBe("error");
          expect(result?.message).toContain("로그인");
        }
        for (const write of WRITES) expect(write).not.toHaveBeenCalled();
      } finally {
        clock?.mockRestore();
      }
    },
  );

  it("allows every valid administrator mutation", async () => {
    mocks.token = await sessionToken("admin");
    for (const action of MUTATIONS) {
      expect((await action(null, mutationForm()))?.status).toBe("success");
    }
    for (const write of WRITES) expect(write).toHaveBeenCalled();
  });

  it.each(["uploader", "admin", "owner"] as const)(
    "preserves %s upload access and its original budget identity",
    async (role) => {
      mocks.token = await sessionToken(role);
      expect(await hasValidSession()).toBe(true);
      expect(await getValidSessionToken()).toBe(mocks.token);
      const response = await reserveUpload(
        new Request("http://localhost/api/uploads", {
          method: "POST",
          body: JSON.stringify({ filename: "match.rofl" }),
        }),
      );
      expect(response.status).toBe(200);
      expect(mocks.createPendingUpload).toHaveBeenCalledExactlyOnceWith(
        mocks.token,
        expect.objectContaining({ role }),
        "match.rofl",
      );
    },
  );
});

describe("login and route authorization", () => {
  it("preserves unauthenticated API 401 and login redirects", async () => {
    const api = await proxy(new NextRequest("http://localhost/api/uploads"));
    expect(api.status).toBe(401);
    const page = await proxy(new NextRequest("http://localhost/games?page=2"));
    expect(page.headers.get("location")).toBe(
      "http://localhost/login?redirectTo=%2Fgames%3Fpage%3D2",
    );
  });

  it.each(["/admin", "/admin/", "/admin/nested", "/upload"])(
    "defers viewer role authorization for %s to the protected entry point",
    async (path) => {
      mocks.token = await sessionToken("viewer");
      const response = await proxy(
        new NextRequest(`http://localhost${path}`, {
          headers: { cookie: `${SESSION_COOKIE}=${mocks.token}` },
        }),
      );
      expect(response.headers.get("x-middleware-next")).toBe("1");
    },
  );

  it.each(["viewer", "admin"] as const)(
    "defers %s audit authority to the owner DAL",
    async (role) => {
      mocks.token = await sessionToken(role);
      for (const path of ["/admin/audit", "/admin/audit/nested"]) {
        const response = await proxy(
          new NextRequest(`http://localhost${path}`, {
            headers: { cookie: `${SESSION_COOKIE}=${mocks.token}` },
          }),
        );
        expect(response.headers.get("x-middleware-next")).toBe("1");
      }
    },
  );

  it.each(["uploader", "admin", "owner"] as const)(
    "allows %s read and upload paths",
    async (role) => {
      mocks.token = await sessionToken(role);
      for (const path of [
        "/members",
        "/games?view=excluded",
        "/upload",
        "/api/uploads",
        "/api/blob/upload",
        "/api/process",
        "/administrator",
      ]) {
        const response = await proxy(
          new NextRequest(`http://localhost${path}`, {
            headers: { cookie: `${SESSION_COOKIE}=${mocks.token}` },
          }),
        );
        expect(response.headers.get("x-middleware-next")).toBe("1");
      }
    },
  );

  it("checks the admin page before any management query without relying on Proxy", async () => {
    await expect(AdminPage()).rejects.toThrow(
      "redirect:/login?redirectTo=%2Fadmin",
    );
    mocks.token = await sessionToken("viewer");
    await expect(AdminPage()).rejects.toThrow("redirect:/members");
    expect(mocks.listMembers).not.toHaveBeenCalled();
    expect(mocks.listUnlinked).not.toHaveBeenCalled();
    mocks.token = await sessionToken("admin");
    expect(renderToStaticMarkup(await AdminPage())).toContain("모임원 추가");
    expect(mocks.listMembers).toHaveBeenCalledOnce();
    expect(mocks.listUnlinked).toHaveBeenCalledOnce();
  });
});

describe("verified role visibility", () => {
  it("renders separate champion rows with localized and unknown positions", async () => {
    mocks.token = await sessionToken("viewer");
    const member = { id: randomUUID(), name: "포지션 모임원", birthYear: null };
    const stats = {
      totalGames: 1,
      wins: 1,
      losses: 0,
      undecided: 0,
      winRate: 100,
      averageKills: 2,
      averageDeaths: 3,
      averageAssists: 4,
    };
    mocks.getMemberHistory.mockResolvedValue({
      member,
      accounts: [],
      stats: { ...stats, totalGames: 3 },
      championStats: ["MIDDLE", "UTILITY", null].map((position) => ({
        ...stats,
        champion: "Ahri",
        position,
      })),
      positionStats: [
        { position: "MIDDLE", totalGames: 2, winRate: 50 },
        { position: "UTILITY", totalGames: 1, winRate: 100 },
        { position: null, totalGames: 1, winRate: null },
      ],
      relationshipStats: [
        {
          kind: "allyGames",
          memberId: randomUUID(),
          memberName: "함께한 친구",
          totalGames: 3,
          wins: 2,
          losses: 1,
          undecided: 0,
          winRate: 200 / 3,
        },
      ],
      games: [],
    });
    const html = renderToStaticMarkup(
      await MemberHistoryPage({
        params: Promise.resolve({ id: member.id }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(html).toContain('<th scope="col">포지션</th>');
    for (const label of ["미드", "서폿", "불명"]) {
      expect(html).toContain(`Ahri</span></th><td>${label}</td><td>1경기</td>`);
    }
    expect(
      html.match(
        /<img[^>]*src="[^"]*\/champion\/Ahri\.png"[^>]*\/><\/span>Ahri/g,
      ),
    ).toHaveLength(3);
    expect(html).not.toContain("제외된 경기는 집계하지 않습니다.");
    expect(html).toContain('<th scope="col">플레이 횟수</th>');
    expect(html).toContain(
      '<th scope="row">미드</th><td>2회</td><td>50.0%</td>',
    );
    expect(html).toContain(
      '<th scope="row">서폿</th><td>1회</td><td>100.0%</td>',
    );
    expect(html).toContain('<th scope="row">불명</th><td>1회</td><td>—</td>');
    expect(html.indexOf("플레이한 챔피언")).toBeLessThan(
      html.indexOf("플레이 포지션"),
    );
    expect(html.indexOf("플레이 포지션")).toBeLessThan(
      html.indexOf("가장 많이 함께한 팀원"),
    );
    expect(html.indexOf("가장 많이 함께한 팀원")).toBeLessThan(
      html.indexOf("연결된 라이엇 계정"),
    );
  });

  it.each(["viewer", "uploader", "admin", "owner"] as const)(
    "restricts member management links for %s, including empty and ambiguous records",
    async (role) => {
      mocks.token = await sessionToken(role);
      const member = {
        id: randomUUID(),
        name: "조회 모임원",
        birthYear: null,
        accounts: [],
      };
      for (const members of [[], [member]]) {
        mocks.listMembers.mockResolvedValue(members);
        const html = renderToStaticMarkup(await MembersPage());
        expect(html).toContain("모임원 정보");
        expect(html.includes('href="/admin"')).toBe(
          role === "admin" || role === "owner",
        );
      }
      mocks.getMemberHistory.mockResolvedValue({
        member,
        accounts: [],
        stats: {
          totalGames: 1,
          wins: 0,
          losses: 0,
          undecided: 1,
          winRate: null,
          averageKills: null,
          averageDeaths: null,
          averageAssists: null,
        },
        championStats: [],
        positionStats: [],
        relationshipStats: [],
        games: [
          {
            ...GAME,
            result: "unknown",
            ambiguous: true,
            champion: null,
            position: null,
            kills: null,
            deaths: null,
            assists: null,
          },
        ],
      });
      const html = renderToStaticMarkup(
        await MemberHistoryPage({
          params: Promise.resolve({ id: member.id }),
          searchParams: Promise.resolve({}),
        }),
      );
      expect(html).toContain("조회 모임원의 전적");
      expect(html).toContain("계정 중복 연결 확인");
      expect(html).toContain("집계할 포지션 전적이 없습니다.");
      expect(html.includes('href="/admin"')).toBe(
        role === "admin" || role === "owner",
      );
    },
  );

  it.each(["viewer", "uploader", "admin", "owner"] as const)(
    "renders navigation for %s",
    async (role) => {
      mocks.token = await sessionToken(role);
      const html = renderToStaticMarkup(
        await AppLayout({ children: <p>조회 내용</p> }),
      );
      expect(html).toContain(
        role === "owner"
          ? "서비스 오너"
          : role === "admin"
            ? "관리자"
            : role === "uploader"
              ? "업로더"
              : "일반 사용자",
      );
      expect(html.includes('href="/admin"')).toBe(
        role === "admin" || role === "owner",
      );
      expect(html).toContain('href="/members"');
      expect(html.includes('href="/upload"')).toBe(role !== "viewer");
      expect(html).toContain('href="/games"');
    },
  );

  it.each(["viewer", "uploader", "admin", "owner"] as const)(
    "renders game reads and restricts controls for %s",
    async (role) => {
      mocks.token = await sessionToken(role);
      for (const excluded of [false, true]) {
        mocks.getGameDetail.mockResolvedValue({
          ...GAME,
          excludedAt: excluded ? new Date() : null,
        });
        const html = renderToStaticMarkup(
          await GameDetailPage({
            params: Promise.resolve({ id: GAME_ID }),
            searchParams: Promise.resolve({}),
          }),
        );
        expect(html).toContain("게임 상세");
        expect(html.includes('data-management="date"')).toBe(
          role === "admin" || role === "owner",
        );
        expect(html.includes('data-management="comment"')).toBe(
          role === "admin" || role === "owner",
        );
        expect(html).toContain("공유 코멘트");
        expect(
          html.includes(
            `data-management="${excluded ? "restore" : "exclude"}"`,
          ),
        ).toBe(role === "admin" || role === "owner");
      }
      const list = renderToStaticMarkup(
        await GamesPage({
          searchParams: Promise.resolve({ view: "excluded" }),
        }),
      );
      expect(list).toContain("상세");
      expect(list.includes('data-management="restore"')).toBe(
        role === "admin" || role === "owner",
      );
    },
  );
});
