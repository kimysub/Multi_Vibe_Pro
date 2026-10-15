import { expect, test } from "./support/tauriHarness";

test.use({ hasTouch: true, viewport: { width: 412, height: 800 } });

test("touch keys and responsive drawers share the desktop session lifecycle", async ({ uiApp }, testInfo) => {
  await uiApp.open();
  const page = uiApp.page;
  const keys = page.locator("#mobile-keys");
  await expect(keys).toBeVisible();
  const centerBounds = await page.locator("#center").boundingBox();
  const terminalBounds = await page.locator("#terminal").boundingBox();
  const keysBounds = await keys.boundingBox();
  if (!centerBounds || !terminalBounds || !keysBounds) throw new Error("terminal and keys must have bounds");
  expect(keysBounds.y + keysBounds.height).toBeLessThanOrEqual(centerBounds.y + centerBounds.height);
  expect(terminalBounds.y + terminalBounds.height).toBeLessThanOrEqual(keysBounds.y);
  await page.screenshot({ path: testInfo.outputPath("mobile-initial.png"), fullPage: true });
  const ctrl = keys.locator('[data-key="ctrl"]');
  await ctrl.tap();
  await expect(ctrl).toHaveAttribute("aria-pressed", "true");
  await keys.locator('[data-key="c"]').tap();
  await expect(ctrl).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await uiApp.snapshot()).invokes.filter(
    (entry) => entry.command === "write" && entry.id === 100,
  ).length).toBeGreaterThan(0);

  const originalIds = (await uiApp.snapshot()).liveBackendIds;
  const sidebar = page.getByRole("button", { name: "Sidebar", exact: true });
  await sidebar.tap();
  await expect(page.locator("#sidebar")).toHaveClass(/drawer-open/);
  await page.screenshot({ path: testInfo.outputPath("mobile-sidebar.png"), fullPage: true });
  await page.keyboard.press("Escape");
  await expect(sidebar).toHaveAttribute("aria-expanded", "false");

  await page.getByRole("button", { name: "Files", exact: true }).tap();
  await expect(page.locator("#file-panel")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("mobile-files.png"), fullPage: true });
  await page.getByRole("button", { name: "Close Files panel" }).tap();
  await expect(page.locator("#file-panel")).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath("mobile-terminal.png"), fullPage: true });

  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.locator("#sidebar")).not.toHaveClass(/collapsed/);
  await expect(keys).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("tablet-terminal.png"), fullPage: true });
  expect((await uiApp.snapshot()).liveBackendIds).toEqual(originalIds);
});
