import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { build } from "esbuild";
import { chromium } from "playwright";
import { spawn } from "node:child_process";

process.env.AUTH_SECRET = randomBytes(32).toString("hex");
process.env.DISCORD_GUILD_ID = "222222222222222222";
process.env.DISCORD_OWNER_USER_ID = "111111111111111111";
const { SESSION_COOKIE, createSessionToken, randomReference } =
  await import("../src/lib/auth.ts");

// Exercise retired routes against the production build. The proxy accepts a
// signed reference, but no database account or external service is required.
const probe = createServer();
probe.listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const origin = "http://127.0.0.1:" + port;
const server = spawn(
  process.execPath,
  [
    "node_modules/next/dist/bin/next",
    "start",
    "-H",
    "127.0.0.1",
    "-p",
    String(port),
  ],
  { stdio: "inherit" },
);
let browser;
try {
  for (let i = 0; i < 80; i++) {
    if (server.exitCode !== null)
      throw new Error("Next server exited before readiness");
    const ready = await fetch(origin + "/login", {
      signal: AbortSignal.timeout(5000),
    }).catch(() => null);
    if (ready?.ok) {
      await ready.text();
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  const cookie =
    SESSION_COOKIE + "=" + (await createSessionToken(randomReference()));
  const root = "/api/tournaments/11111111-1111-4111-8111-111111111111";
  const guest = await fetch(origin + root + "/uploads", {
    method: "POST",
    signal: AbortSignal.timeout(8000),
  });
  assert.equal(guest.status, 401);
  await guest.body?.cancel();
  for (const [method, path] of [
    ["GET", "/tournaments"],
    ["POST", root + "/uploads"],
    ["GET", root + "/uploads/22222222-2222-4222-8222-222222222222"],
    ["POST", root + "/process"],
  ]) {
    const response = await fetch(origin + path, {
      method,
      headers: { cookie },
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
    assert.equal(response.status, 404, path);
    await response.body?.cancel();
  }
  // Run the real upload form and queue with local transport substitutes.
  const bundle = await build({
    stdin: {
      contents: `import { createRoot } from "react-dom/client";
 import UploadForm from "./src/app/(app)/upload/upload-form";
 createRoot(document.querySelector("main")).render(<UploadForm/>);`,
      loader: "tsx",
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      {
        name: "isolated-ui",
        setup(build) {
          build.onResolve(
            { filter: /^(next\/link|@vercel\/blob\/client)$/ },
            ({ path }) => ({ path, namespace: "fixture" }),
          );
          build.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({
            loader: "jsx",
            contents:
              path === "next/link"
                ? "export default function Link(props){return <a {...props}/>;}"
                : 'export async function upload(path){return {url:"https://example.invalid/"+path};}',
            resolveDir: process.cwd(),
          }));
        },
      },
    ],
  });
  browser = await chromium.launch();
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const requests = [];
  await page.route("**/*", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/upload")
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><meta charset="utf-8"><main></main>',
      });
    if (path.startsWith("/games/"))
      return route.fulfill({ body: "game detail", contentType: "text/plain" });
    if (!["/api/uploads", "/api/process"].includes(path)) return route.abort();
    const data = route.request().postDataJSON();
    requests.push(path);
    if (path === "/api/uploads")
      return route.fulfill({
        json: {
          uploadId: data.filename,
          nonce: "fixture",
          access: "private",
          pathname: "replays/" + data.filename,
        },
      });
    return route.fulfill({
      json: {
        gameId: "same-game",
        duplicate: data.originalFilename === "second.rofl",
      },
    });
  });
  await page.goto(origin + "/upload");
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  for (const width of [375, 1200]) {
    await page.setViewportSize({ width, height: 800 });
    requests.length = 0;
    await page.locator("#replay").setInputFiles(
      ["first.rofl", "second.rofl"].map((name) => ({
        name,
        mimeType: "application/octet-stream",
        buffer: Buffer.from("fixture"),
      })),
    );
    await page.getByRole("button", { name: "선택한 파일 업로드" }).click();
    await page
      .getByText("처리 2/2 · 저장 1 · 중복 1", { exact: false })
      .waitFor();
    assert.deepEqual(requests, [
      "/api/uploads",
      "/api/process",
      "/api/uploads",
      "/api/process",
    ]);
    assert.equal(await page.locator('a[href="/games/same-game"]').count(), 2);
  }
  await page
    .getByRole("link", { name: /게임 보기/ })
    .first()
    .click();
  await page.waitForURL(origin + "/games/same-game");
  console.log(
    "Retired routes returned 404. Desktop and mobile upload queues and result links passed with mocked transport.",
  );
} finally {
  await browser?.close();
  server.kill("SIGTERM");
}
