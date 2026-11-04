import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const fixturePath = join(root, "scripts/fixtures/tournament-ui");
const temporary = await mkdtemp(join(tmpdir(), "llvy-tournament-ui-"));
let server;
let browser;

try {
  await build({
    absWorkingDir: root,
    entryPoints: [join(fixturePath, "app.tsx")],
    bundle: true,
    platform: "browser",
    format: "esm",
    jsx: "automatic",
    outfile: join(temporary, "app.js"),
    define: { "process.env.NODE_ENV": '"development"' },
    plugins: [
      {
        name: "tournament-ui-boundaries",
        setup(builder) {
          builder.onResolve({ filter: /^next\/link$/ }, () => ({
            path: "link",
            namespace: "fixture",
          }));
          builder.onResolve({ filter: /^\.\/actions$/ }, (args) =>
            args.importer === join(root, "src/app/(app)/tournaments/forms.tsx")
              ? { path: join(fixturePath, "actions.ts") }
              : null,
          );
          builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
            resolveDir: root,
            loader: "js",
            contents:
              'import React from "react"; export default function Link(props) { return React.createElement("a", props); }',
          }));
        },
      },
    ],
  });
  const bundle = await readFile(join(temporary, "app.js"));
  server = createServer((request, response) => {
    response.setHeader("Cache-Control", "no-store");
    if (request.url === "/app.js") {
      response.setHeader("Content-Type", "text/javascript");
      response.end(bundle);
    } else {
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.end(
        '<!doctype html><html lang="ko"><meta charset="utf-8"><div id="root"></div><script type="module" src="/app.js"></script></html>',
      );
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {}),
  });
  const context = await browser.newContext({ serviceWorkers: "block" });
  const unexpectedRequests = [];
  await context.route("**/*", async (route) => {
    if (new URL(route.request().url()).origin === origin)
      await route.continue();
    else {
      unexpectedRequests.push(route.request().url());
      await route.abort();
    }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6_000);
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const fields = () =>
    page
      .locator("form")
      .evaluate((form) => Object.fromEntries(new FormData(form)));
  const calls = () => page.evaluate(() => window.tournamentFormFixture.calls);
  const blank = {
    id: "",
    name: "",
    startsOn: "",
    endsOn: "",
    status: "preparing",
  };
  const enteredName = "  봄   대회  ";
  const failures = [];

  for (const mode of [
    "create",
    "before",
    "after",
    "mock-same",
    "mock-before",
    "mock-after",
  ]) {
    try {
      await page.goto(`${origin}/?mode=${mode}`);
      await page.getByLabel("대회 이름", { exact: true }).fill(enteredName);
      await page.getByLabel("시작일", { exact: true }).fill("2026-11-03");
      await page
        .getByLabel("종료일 (선택)", { exact: true })
        .fill("2026-11-02");
      await page.locator('select[name="status"]').selectOption("completed");
      const attempted = await fields();
      await page.getByRole("button").click();
      await page
        .getByText("종료일은 시작일 이후로 입력하세요.", { exact: true })
        .waitFor();
      assert.deepEqual(
        await fields(),
        attempted,
        "Validation failure must retain all inputs",
      );
      assert.equal(
        await page.evaluate(() => window.tournamentFormFixture.saved),
        null,
      );
      await page.getByLabel("종료일 (선택)", { exact: true }).fill("");
      await page.getByRole("button").click();
      await page.getByText("저장했습니다.", { exact: false }).waitFor();
      if (mode === "after" || mode === "mock-after")
        await page.evaluate(() =>
          window.tournamentFormFixture.applyServerProps(),
        );
      const saved = await page.evaluate(
        () => window.tournamentFormFixture.saved,
      );
      assert.equal(
        saved.name,
        enteredName,
        "The actual validator must preserve name whitespace",
      );
      assert.equal(saved.endsOn, null);
      const link = page.getByRole("link", { name: "저장한 항목 보기" });
      await link.waitFor();
      assert.equal(await link.getAttribute("href"), "/tournaments/cup");
      const expectedName =
        mode === "mock-same"
          ? "Original cup"
          : mode.startsWith("mock-")
            ? "Name supplied by mock response"
            : enteredName;
      assert.deepEqual(
        await fields(),
        mode === "create"
          ? blank
          : {
              id: "cup",
              name: expectedName,
              startsOn: "2026-11-03",
              endsOn: "",
              status: "completed",
            },
      );
      if (mode === "create") {
        await page.getByRole("button").click();
        assert.equal(
          await calls(),
          2,
          "An empty form must not recreate the previous tournament",
        );
        await page.getByLabel("대회 이름", { exact: true }).fill("Second cup");
        await page.getByLabel("시작일", { exact: true }).fill("2026-12-01");
        await page.getByRole("button").click();
        await page.waitForFunction(
          () => document.querySelector('[name="name"]').value === "",
        );
        assert.equal(await calls(), 3);
        assert.deepEqual(await fields(), blank);
        await link.waitFor();
      }
      console.log(
        `${mode}: validation preservation, successful refresh and feedback passed`,
      );
    } catch (error) {
      failures.push(new Error(`${mode}: ${error.message}`, { cause: error }));
    }
  }
  assert.deepEqual(pageErrors, [], "Unexpected React/browser errors");
  assert.deepEqual(
    unexpectedRequests,
    [],
    "The fixture must not contact external services",
  );
  if (failures.length)
    throw new AggregateError(failures, "Tournament UI regression failures");
  console.log(
    "Tournament UI: 6 Chromium cases passed; persistence, authorization and RSC transport are isolated.",
  );
} finally {
  try {
    await browser?.close();
  } finally {
    try {
      if (server?.listening) {
        server.closeAllConnections();
        await new Promise((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
      }
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }
}
