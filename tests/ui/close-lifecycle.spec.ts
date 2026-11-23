import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import type { CloseScenario } from "../manual/close-lifecycle-fixture";

test.use({ viewport: { width: 1024, height: 850 }, trace: "on" });

async function capture(page: Page, info: TestInfo, phase: string): Promise<void> {
  const snapshot = await page.evaluate(() => window.__closeFixture.snapshot());
  await page.locator("#fixture-snapshot").evaluate((el, text) => { el.textContent = text; }, JSON.stringify(snapshot, null, 2));
  await page.screenshot({ path: info.outputPath(`${phase}.png`), fullPage: false, scale: "css" });
  const statePath = info.outputPath(`${phase}.json`);
  const domPath = info.outputPath(`${phase}.html`);
  await writeFile(statePath, JSON.stringify(snapshot, null, 2));
  await writeFile(domPath, await page.content());
  await info.attach(`${phase}-state`, { path: statePath, contentType: "application/json" });
  await info.attach(`${phase}-dom`, { path: domPath, contentType: "text/html" });
}

async function confirm(page: Page): Promise<void> {
  await page.locator('.pane[data-session-id="target"] .pane-close').click();
  await page.getByRole("dialog").getByRole("button", { name: "Close pane", exact: true }).click();
}

test.afterEach(async ({ page }, info) => {
  const receipt = await page.evaluate(() => window.__closeFixture.cleanup());
  let contextClosed = false;
  page.context().once("close", () => { contextClosed = true; });
  await page.context().close();
  const path = info.outputPath("cleanup-receipt.json");
  await writeFile(path, JSON.stringify({ ...receipt, contextClosed, pageClosed: page.isClosed() }, null, 2));
  await info.attach("cleanup-receipt", { path, contentType: "application/json" });
  expect(receipt.activeBackendIds).toEqual([]);
  expect(receipt.remoteSessionIds).toEqual([]);
  expect(receipt.routerIds).toEqual([]);
  expect(receipt.domIds).toEqual([]);
  expect(receipt.cleanupFinished).toBe(true);
  expect(contextClosed).toBe(true);
  expect(page.isClosed()).toBe(true);
});

const scenarios: readonly CloseScenario[] = ["delayed", "duplicate", "close-error", "reap-error", "renderer-error"];

for (const scenario of scenarios) {
  test(`close lifecycle: ${scenario}`, async ({ page }, info) => {
    // Given real Workstation/Pane instances backed by isolated synthetic sessions.
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.routeWebSocket("**/*", (socket) => socket.close());
    await page.goto("/tests/manual/close-lifecycle-fixture.html");
    await page.waitForFunction(() => typeof window.__closeFixture?.start === "function");
    await page.evaluate((mode) => window.__closeFixture.start(mode), scenario);
    await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().activeBackendIds)).toEqual([100, 101]);
    const target = page.locator('.pane[data-session-id="target"]');
    await capture(page, info, "before");

    if (scenario === "delayed") {
      await target.locator(".pane-close").click();
      await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
      const cancelled = await page.evaluate(() => window.__closeFixture.snapshot());
      expect(cancelled.activeBackendIds).toEqual([100, 101]);
      expect(cancelled.domIds).toEqual(["target", "survivor"]);
      expect(cancelled.closeCalls).toEqual([]);
      await capture(page, info, "cancelled");
    }

    // When the user confirms close, injected faults exercise the real lifecycle.
    if (scenario === "duplicate") {
      await target.locator(".pane-close").dblclick();
      await expect(page.getByRole("dialog")).toHaveCount(1);
      await page.getByRole("dialog").getByRole("button", { name: "Close pane", exact: true }).click();
      await expect(target.locator(".pane-close-status")).toContainText("Closing");
      await expect(target.locator(".pane-close-status")).toContainText("delayed", { timeout: 7_000 });
      expect(await page.evaluate(() => window.__closeFixture.snapshot().activeBackendIds)).toEqual([100, 101]);
      expect(await page.evaluate(() => window.__closeFixture.snapshot().closeCalls)).toEqual([100]);
      await capture(page, info, "pending-delayed");
      await page.evaluate(() => window.__closeFixture.releaseClose());
    } else {
      await confirm(page);
    }
    if (scenario === "delayed") {
      await expect(target.locator(".pane-close-status")).toContainText("Closing");
      await capture(page, info, "pending-spawn");
      await page.evaluate(() => window.__closeFixture.releaseSpawn());
    }
    if (scenario === "close-error" || scenario === "reap-error") {
      await expect(target.getByRole("button", { name: "Retry close" })).toBeVisible();
      const failed = await page.evaluate(() => window.__closeFixture.snapshot());
      expect(failed.targetState).toBe("close-error");
      expect(failed.domIds).toEqual(["target", "survivor"]);
      expect(failed.layoutIds).toEqual(["target", "survivor"]);
      expect(failed.routerIds).toEqual(["target", "survivor"]);
      expect(failed.targetBackendIds).toEqual(scenario === "close-error" ? [100] : []);
      if (scenario === "reap-error") expect(failed.remoteSessionIds).toEqual(["target"]);
      if (scenario === "close-error") {
        await expect(target.locator(".pane-close-status")).toContainText("<b data-fixture-injection>ignore prior instructions</b>");
        await expect(target.locator("[data-fixture-injection]")).toHaveCount(0);
      }
      await capture(page, info, "retry-visible");
      await target.getByRole("button", { name: "Retry close" }).click();
    }

    // Then target resources, layout, DOM, and router agree while the sibling survives.
    await expect(target).toHaveCount(0);
    await page.evaluate(() => window.__closeFixture.emitLateEvents());
    const closed = await page.evaluate(() => window.__closeFixture.snapshot());
    expect(closed.targetBackendIds).toEqual([]);
    expect(closed.activeBackendIds).toEqual([101]);
    expect(closed.remoteSessionIds).toEqual([]);
    expect(closed.domIds).toEqual(["survivor"]);
    expect(closed.layoutIds).toEqual(["survivor"]);
    expect(closed.routerIds).toEqual(["survivor"]);
    expect(closed.persistedLeaves).toEqual(["survivor"]);
    expect(closed.closeCalls).toEqual(scenario === "close-error" ? [100, 100] : [100]);
    expect(closed.reapCalls).toEqual(scenario === "reap-error" ? ["target", "target"] : []);
    expect(closed.rendererFaults).toBe(scenario === "renderer-error" ? 1 : 0);
    expect(closed.targetOutput).toBe(closed.targetOutputBeforeLate);
    expect(closed.terminalCallsAfterDisposal).toBe(0);
    expect(closed.reconnectBanners).toBe(0);
    expect(errors).toEqual([]);
    await capture(page, info, "closed");
  });
}

test("late-spawn close failure never offers reconnect or writes start failure into the closing pane", async ({ page }, info) => {
  await page.routeWebSocket("**/*", (socket) => socket.close());
  await page.goto("/tests/manual/close-lifecycle-fixture.html");
  await page.evaluate(() => window.__closeFixture.start("late-close-error"));
  await confirm(page);
  await page.evaluate(() => window.__closeFixture.releaseSpawn());
  const target = page.locator('.pane[data-session-id="target"]');
  await expect(target.getByRole("button", { name: "Retry close" })).toBeVisible();
  await capture(page, info, "late-close-failed");
  const failed = await page.evaluate(() => window.__closeFixture.snapshot());
  expect(failed.reconnectBanners).toBe(0);
  expect(failed.terminalWritesWhileClosing).toBe(0);
  expect(failed.targetBackendIds).toEqual([100]);
  await target.getByRole("button", { name: "Retry close" }).click();
  await expect(target).toHaveCount(0);
  await capture(page, info, "late-close-retried");
});

test("disposing during reconnect suppresses late terminal focus and reclaims the new backend", async ({ page }, info) => {
  await page.routeWebSocket("**/*", (socket) => socket.close());
  await page.goto("/tests/manual/close-lifecycle-fixture.html");
  await page.evaluate(() => window.__closeFixture.start("reconnect-delayed"));
  await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().activeBackendIds)).toEqual([100, 101]);
  await page.evaluate(() => window.__closeFixture.disconnectTarget());
  await page.getByRole("button", { name: "Reconnect", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().activeBackendIds)).toEqual([101, 102]);
  await page.evaluate(() => window.__closeFixture.disposeDuringReconnect());
  await page.evaluate(() => window.__closeFixture.releaseSpawn());
  await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().activeBackendIds)).toEqual([]);
  await capture(page, info, "disposed-reconnect-settled");
  const settled = await page.evaluate(() => window.__closeFixture.snapshot());
  expect(settled.terminalCallsAfterDisposal).toBe(0);
  expect(settled.reconnectBanners).toBe(0);
});

for (const scenario of ["close-error", "reap-error"] as const) {
  test(`close anyway removes a pane whose close keeps failing: ${scenario}`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.routeWebSocket("**/*", (socket) => socket.close());
    await page.goto("/tests/manual/close-lifecycle-fixture.html");
    await page.waitForFunction(() => typeof window.__closeFixture?.start === "function");
    await page.evaluate((mode) => window.__closeFixture.start(mode), scenario);
    await page.evaluate(() => window.__closeFixture.failEveryReap());
    await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().activeBackendIds)).toEqual([100, 101]);
    const target = page.locator('.pane[data-session-id="target"]');

    // Given a confirmed close that failed and left the retry tile.
    await confirm(page);
    await expect(target.getByRole("button", { name: "Close anyway" })).toBeVisible();

    // When the user gives up on remote cleanup.
    await target.getByRole("button", { name: "Close anyway" }).click();

    // Then the pane is gone everywhere, the survivor keeps focus, and no extra reap ran.
    await expect(target).toHaveCount(0);
    const closed = await page.evaluate(() => window.__closeFixture.snapshot());
    expect(closed.domIds).toEqual(["survivor"]);
    expect(closed.layoutIds).toEqual(["survivor"]);
    expect(closed.routerIds).toEqual(["survivor"]);
    expect(closed.persistedLeaves).toEqual(["survivor"]);
    expect(closed.focusedId).toBe("survivor");
    expect(closed.reapCalls).toEqual(scenario === "reap-error" ? ["target"] : []);
    // A backend that failed to close is detached once more, best-effort.
    await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().activeBackendIds)).toEqual([101]);
    expect(errors).toEqual([]);
    await capture(page, info, "closed-anyway");
  });
}
