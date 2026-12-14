import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import LoginPage from "./page";

afterEach(() => vi.unstubAllEnvs());

async function login(url?: string) {
  vi.stubEnv("MAIN_SIGNUP_URL", url);
  return renderToStaticMarkup(
    await LoginPage({ searchParams: Promise.resolve({}) }),
  );
}

it.each([
  undefined,
  " ",
  "invalid",
  "javascript:alert(1)",
  "https://user:pass@example.org",
])("omits signup when the destination is %s", async (url) => {
  const html = await login(url);
  expect(html).toContain("전적 관리");
  expect(html).toContain("Discord로 시작하기");
  expect(html).not.toContain("가입하기");
  expect(html).not.toContain("아직 모임원이 아니라면?");
});

it("renders an explicitly configured signup destination", async () => {
  const html = await login(" https://example.org/join ");
  expect(html).toContain('href="https://example.org/join"');
  expect(html).toContain("아직 모임원이 아니라면?");
});
