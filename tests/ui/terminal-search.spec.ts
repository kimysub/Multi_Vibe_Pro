import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1100, height: 850 } });

test.afterEach(async ({ page }) => {
  const receipt = await page.evaluate(() => window.__closeFixture.cleanup());
  await page.context().close();
  expect(receipt.activeBackendIds).toEqual([]);
});

test("Ctrl+Shift+F finds text in the focused pane and Escape returns focus", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.routeWebSocket("**/*", (socket) => socket.close());
  await page.goto("/tests/manual/close-lifecycle-fixture.html");
  await page.evaluate(() => window.__closeFixture.startProjectDelete());
  await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().activeBackendIds)).toEqual([100, 101]);
  await page.evaluate(() => window.__closeFixture.emitOutput("alpha\r\nneedle one\r\nbeta\r\nneedle two\r\n"));

  await page.locator('.pane[data-session-id="target"] .xterm').click();
  await page.keyboard.press("Control+Shift+F");
  const bar = page.getByRole("search", { name: "Find in terminal" });
  await expect(bar).toBeVisible();
  const input = bar.getByRole("searchbox", { name: "Find in this terminal" });
  await expect(input).toBeFocused();

  await input.fill("needle");
  await expect(bar.getByRole("status")).toHaveText("1/2");
  await input.press("Enter");
  await expect(bar.getByRole("status")).toHaveText("2/2");
  await input.fill("missing");
  await expect(bar.getByRole("status")).toHaveText("No matches");

  await input.press("Escape");
  await expect(bar).toBeHidden();
  expect(pageErrors).toEqual([]);
});
