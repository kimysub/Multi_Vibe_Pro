import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const playwrightRoot = process.env.CODEX_PLAYWRIGHT_ROOT;
if (!playwrightRoot) throw new TypeError("CODEX_PLAYWRIGHT_ROOT is required");
const { chromium } = require(playwrightRoot);

const workspace = process.cwd();
const port = Number.parseInt(process.env.TASK1_UI_PORT ?? "41863", 10);
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new TypeError("TASK1_UI_PORT must be an integer between 1024 and 65535");
}
const outputDir = path.resolve(process.env.TASK1_OUTPUT_DIR ?? ".omo/evidence/windows-ui/task1-frontend/fresh");
const chromePath = "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe";
const baseUrl = `http://127.0.0.1:${port}`;

await mkdir(outputDir, { recursive: true });
const serverLog = [];
const vitePath = path.join(workspace, "node_modules", "vite", "bin", "vite.js");
const server = spawn(process.execPath, [
  vitePath,
  "--configLoader", "runner",
  "--host", "127.0.0.1",
  "--port", String(port),
  "--strictPort",
], { cwd: workspace, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
server.stdout.on("data", (chunk) => serverLog.push(chunk.toString()));
server.stderr.on("data", (chunk) => serverLog.push(chunk.toString()));

async function waitForServer() {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`Vite exited ${server.exitCode}: ${serverLog.join("")}`);
    try {
      const response = await fetch(`${baseUrl}/tests/ui/task1-lifecycle-controls.html`);
      if (response.ok) return;
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Vite did not become ready within 30 seconds");
}

function expectedClosed(state) {
  assert.deepEqual(state.targetBackendIds, []);
  assert.deepEqual(state.activeBackendIds, [101]);
  assert.deepEqual(state.remoteSessionIds, []);
  assert.deepEqual(state.domIds, ["survivor"]);
  assert.deepEqual(state.layoutIds, ["survivor"]);
  assert.deepEqual(state.routerIds, ["survivor"]);
  assert.deepEqual(state.persistedLeaves, ["survivor"]);
}

async function snapshot(page) {
  return page.evaluate(() => window.__closeFixture.snapshot());
}

async function capture(page, label) {
  const state = await snapshot(page);
  await writeFile(path.join(outputDir, `${label}.json`), `${JSON.stringify(state, null, 2)}\n`, "utf8");
  await page.screenshot({ path: path.join(outputDir, `${label}.png`), fullPage: true });
  return state;
}

async function openScenario(page, label) {
  await page.goto(`${baseUrl}/tests/ui/task1-lifecycle-controls.html`);
  await page.getByRole("button", { name: `Start ${label}` }).click();
  await page.waitForFunction(() => {
    const state = window.__closeFixture.snapshot();
    return JSON.stringify(state.activeBackendIds) === "[100,101]";
  });
}

async function confirmClose(page) {
  await page.locator('.pane[data-session-id="target"] .pane-close').click();
  await page.getByRole("dialog").getByRole("button", { name: "Close pane", exact: true }).click();
}

async function waitForTargetRemoval(page) {
  await page.locator('.pane[data-session-id="target"]').waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Emit post-close events" }).click();
  expectedClosed(await snapshot(page));
}

async function cleanupFixture(page) {
  const available = await page.evaluate(() => typeof window.__closeFixture === "object").catch(() => false);
  if (!available) return;
  await page.getByRole("button", { name: "Cleanup fixture" }).click();
  await page.waitForFunction(() => window.__closeFixture.snapshot().cleanupFinished);
  const receipt = await snapshot(page);
  assert.deepEqual(receipt.activeBackendIds, []);
  assert.deepEqual(receipt.remoteSessionIds, []);
  assert.deepEqual(receipt.routerIds, []);
  assert.deepEqual(receipt.domIds, []);
}

let browser;
let context;
let page;
const results = [];
try {
  await waitForServer();
  browser = await chromium.launch({ executablePath: chromePath, headless: true });
  context = await browser.newContext({ viewport: { width: 1024, height: 850 } });
  await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
  page = await context.newPage();

  for (let iteration = 1; iteration <= 3; iteration += 1) {
    await openScenario(page, "delayed spawn");
    await confirmClose(page);
    await page.getByRole("button", { name: "Resolve delayed spawn" }).click();
    await waitForTargetRemoval(page);
    results.push({ iteration, scenario: "delayed-spawn", state: await capture(page, `iteration-${iteration}-delayed-spawn`) });
    await cleanupFixture(page);

    await openScenario(page, "duplicate close");
    await page.locator('.pane[data-session-id="target"] .pane-close').dblclick();
    assert.equal(await page.getByRole("dialog").count(), 1);
    await page.getByRole("dialog").getByRole("button", { name: "Close pane", exact: true }).click();
    await page.locator('.pane[data-session-id="target"] .pane-close-status').waitFor({ state: "visible" });
    await page.waitForTimeout(5_200);
    assert.match(await page.locator('.pane[data-session-id="target"] .pane-close-status').innerText(), /delayed/i);
    assert.deepEqual((await snapshot(page)).closeCalls, [100]);
    await page.getByRole("button", { name: "Resolve delayed close" }).click();
    await waitForTargetRemoval(page);
    const duplicate = await capture(page, `iteration-${iteration}-duplicate-close`);
    assert.deepEqual(duplicate.closeCalls, [100]);
    results.push({ iteration, scenario: "duplicate-close", state: duplicate });
    await cleanupFixture(page);

    await openScenario(page, "close failure");
    await confirmClose(page);
    await page.getByRole("button", { name: "Retry close" }).waitFor({ state: "visible" });
    const failed = await capture(page, `iteration-${iteration}-close-error`);
    assert.equal(failed.targetState, "close-error");
    assert.deepEqual(failed.closeCalls, [100]);
    await page.getByRole("button", { name: "Retry close" }).click();
    await waitForTargetRemoval(page);
    const retried = await capture(page, `iteration-${iteration}-close-retry`);
    assert.deepEqual(retried.closeCalls, [100, 100]);
    results.push({ iteration, scenario: "close-retry", state: retried });
    await cleanupFixture(page);

    await openScenario(page, "reap failure");
    await confirmClose(page);
    await page.getByRole("button", { name: "Retry close" }).waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Retry close" }).click();
    await waitForTargetRemoval(page);
    const reaped = await capture(page, `iteration-${iteration}-reap-retry`);
    assert.deepEqual(reaped.closeCalls, [100]);
    assert.deepEqual(reaped.reapCalls, ["target", "target"]);
    results.push({ iteration, scenario: "reap-retry", state: reaped });
    await cleanupFixture(page);

    await openScenario(page, "renderer dispose failure");
    await confirmClose(page);
    await waitForTargetRemoval(page);
    const renderer = await capture(page, `iteration-${iteration}-renderer-dispose`);
    assert.equal(renderer.rendererFaults, 1);
    results.push({ iteration, scenario: "renderer-dispose", state: renderer });
    await cleanupFixture(page);
  }

  await writeFile(path.join(outputDir, "summary.json"), `${JSON.stringify({ pass: true, results }, null, 2)}\n`, "utf8");
  await context.tracing.stop({ path: path.join(outputDir, "trace.zip") });
  console.log(`PASS iterations=3 scenarios=${results.length} output=${outputDir}`);
} catch (error) {
  if (page) await page.screenshot({ path: path.join(outputDir, "failure.png"), fullPage: true }).catch(() => {});
  await writeFile(path.join(outputDir, "summary.json"), `${JSON.stringify({ pass: false, error: error instanceof Error ? error.message : String(error), results }, null, 2)}\n`, "utf8");
  throw error;
} finally {
  if (page) await cleanupFixture(page).catch(() => {});
  if (context) await context.close().catch(() => {});
  if (browser) await browser.close().catch(() => {});
  server.kill();
  await Promise.race([once(server, "exit"), new Promise((resolve) => setTimeout(resolve, 5_000))]);
  if (server.exitCode === null) server.kill("SIGKILL");
  await writeFile(path.join(outputDir, "vite.log"), serverLog.join(""), "utf8");
}
