import { writeFile } from "node:fs/promises";
import { expect, test, type Page, type TestInfo } from "@playwright/test";

test.use({ viewport: { width: 1024, height: 850 }, trace: "on" });

const iterations: readonly number[] = [1, 2, 3];

async function openScenario(page: Page, scenario: string): Promise<void> {
  await page.goto("/tests/ui/task1-lifecycle-controls.html");
  await page.getByRole("button", { name: `Start ${scenario}` }).click();
  await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().activeBackendIds)).toEqual([100, 101]);
}

async function confirmTargetClose(page: Page): Promise<void> {
  await page.locator('.pane[data-session-id="target"] .pane-close').click();
  await page.getByRole("dialog").getByRole("button", { name: "Close pane", exact: true }).click();
}

async function assertClosedSurface(page: Page): Promise<void> {
  await expect(page.locator('.pane[data-session-id="target"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Emit post-close events" }).click();
  const state = await page.evaluate(() => window.__closeFixture.snapshot());
  expect(state.targetBackendIds).toEqual([]);
  expect(state.activeBackendIds).toEqual([101]);
  expect(state.remoteSessionIds).toEqual([]);
  expect(state.domIds).toEqual(["survivor"]);
  expect(state.layoutIds).toEqual(["survivor"]);
  expect(state.routerIds).toEqual(["survivor"]);
  expect(state.persistedLeaves).toEqual(["survivor"]);
}

async function capture(page: Page, info: TestInfo, label: string): Promise<void> {
  const state = await page.evaluate(() => window.__closeFixture.snapshot());
  const json = `${JSON.stringify(state, null, 2)}\n`;
  await writeFile(info.outputPath(`${label}.json`), json, "utf8");
  await page.screenshot({ path: info.outputPath(`${label}.png`), fullPage: true });
  await info.attach(`${label}-state`, { body: json, contentType: "application/json" });
}

async function cleanup(page: Page): Promise<void> {
  const available = await page.evaluate(() => typeof window.__closeFixture === "object").catch(() => false);
  if (!available) return;
  await page.getByRole("button", { name: "Cleanup fixture" }).click();
  await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().cleanupFinished)).toBe(true);
  const receipt = await page.evaluate(() => window.__closeFixture.snapshot());
  expect(receipt.activeBackendIds).toEqual([]);
  expect(receipt.remoteSessionIds).toEqual([]);
  expect(receipt.routerIds).toEqual([]);
  expect(receipt.domIds).toEqual([]);
}

test.afterEach(async ({ page }) => {
  await cleanup(page);
});

for (const iteration of iterations) {
  test(`task 1 lifecycle controls iteration ${iteration}`, async ({ page }, info) => {
    await openScenario(page, "delayed spawn");
    await confirmTargetClose(page);
    await page.getByRole("button", { name: "Resolve delayed spawn" }).click();
    await assertClosedSurface(page);
    await capture(page, info, `iteration-${iteration}-delayed-spawn`);
    await cleanup(page);

    await openScenario(page, "duplicate close");
    await page.locator('.pane[data-session-id="target"] .pane-close').dblclick();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await page.getByRole("dialog").getByRole("button", { name: "Close pane", exact: true }).click();
    await page.getByRole("button", { name: "Resolve delayed close" }).click();
    await assertClosedSurface(page);
    expect(await page.evaluate(() => window.__closeFixture.snapshot().closeCalls)).toEqual([100]);
    await capture(page, info, `iteration-${iteration}-duplicate-close`);
    await cleanup(page);

    await openScenario(page, "close failure");
    await confirmTargetClose(page);
    await expect(page.getByRole("button", { name: "Retry close" })).toBeVisible();
    expect(await page.evaluate(() => window.__closeFixture.snapshot().targetState)).toBe("close-error");
    await page.getByRole("button", { name: "Retry close" }).click();
    await assertClosedSurface(page);
    expect(await page.evaluate(() => window.__closeFixture.snapshot().closeCalls)).toEqual([100, 100]);
    await capture(page, info, `iteration-${iteration}-close-retry`);
    await cleanup(page);

    await openScenario(page, "reap failure");
    await confirmTargetClose(page);
    await expect(page.getByRole("button", { name: "Retry close" })).toBeVisible();
    await page.getByRole("button", { name: "Retry close" }).click();
    await assertClosedSurface(page);
    expect(await page.evaluate(() => window.__closeFixture.snapshot().closeCalls)).toEqual([100]);
    expect(await page.evaluate(() => window.__closeFixture.snapshot().reapCalls)).toEqual(["target", "target"]);
    await capture(page, info, `iteration-${iteration}-reap-retry`);
    await cleanup(page);

    await openScenario(page, "renderer dispose failure");
    await confirmTargetClose(page);
    await assertClosedSurface(page);
    expect(await page.evaluate(() => window.__closeFixture.snapshot().rendererFaults)).toBe(1);
    await page.locator('.pane[data-session-id="survivor"]').click();
    expect(await page.evaluate(() => window.__closeFixture.snapshot().focusedId)).toBe("survivor");
    await capture(page, info, `iteration-${iteration}-renderer-dispose`);
  });
}
