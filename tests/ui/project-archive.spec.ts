import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1100, height: 850 } });

test.afterEach(async ({ page }) => {
  const receipt = await page.evaluate(() => window.__closeFixture.cleanup());
  await page.context().close();
  expect(receipt.activeBackendIds).toEqual([]);
  expect(receipt.cleanupFinished).toBe(true);
});

test("archive closes and reaps every pane, keeps settings, and restore reopens the project", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.routeWebSocket("**/*", (socket) => socket.close());
  await page.goto("/tests/manual/close-lifecycle-fixture.html");
  await page.evaluate(() => window.__closeFixture.startProjectDelete());
  await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().activeBackendIds)).toEqual([100, 101]);

  await page.getByRole("button", { name: "Project actions for Remote fixture" }).click();
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("tmux sessions on the host are deleted");
  await dialog.getByRole("button", { name: "Archive", exact: true }).click();

  // The fixture fails the first reap: the project stays active with a retry.
  await expect(page.getByRole("button", { name: "Retry archive", exact: true })).toBeVisible();
  const failed = await page.evaluate(() => window.__closeFixture.snapshot());
  expect(failed.archivedProjectIds).toEqual([]);

  await page.getByRole("button", { name: "Retry archive", exact: true }).click();
  await expect(page.getByRole("button", { name: "Archived (1)" })).toBeVisible();
  const archived = await page.evaluate(() => window.__closeFixture.snapshot());
  expect(archived.projectIds).toEqual(["remote-project", "local-project"]);
  expect(archived.archivedProjectIds).toEqual(["remote-project"]);
  expect(archived.selectedProjectId).toBe("local-project");
  expect(archived.reapCalls).toEqual(["target", "target-two", "target"]);
  expect(archived.remoteSessionIds).toEqual([]);
  await expect(page.getByRole("button", { name: "Project actions for Remote fixture" })).toHaveCount(0);

  // Expand and restore: it returns to the list, selected, with a fresh pane.
  await page.getByRole("button", { name: "Archived (1)" }).click();
  await page.getByRole("button", { name: "Restore Remote fixture" }).click();
  await expect(page.getByRole("button", { name: /Archived \(/ })).toHaveCount(0);
  const restored = await page.evaluate(() => window.__closeFixture.snapshot());
  expect(restored.archivedProjectIds).toEqual([]);
  expect(restored.selectedProjectId).toBe("remote-project");
  await expect(page.getByRole("button", { name: "Project actions for Remote fixture" })).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test("an archived project can be deleted without touching panes", async ({ page }) => {
  await page.routeWebSocket("**/*", (socket) => socket.close());
  await page.goto("/tests/manual/close-lifecycle-fixture.html");
  await page.evaluate(() => window.__closeFixture.startProjectDelete());
  await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().activeBackendIds)).toEqual([100, 101]);
  await page.evaluate(() => window.__closeFixture.failEveryReap());

  await page.getByRole("button", { name: "Project actions for Remote fixture" }).click();
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Archive", exact: true }).click();
  await page.getByRole("button", { name: "Archive anyway", exact: true }).click();
  await expect(page.getByRole("button", { name: "Archived (1)" })).toBeVisible();

  await page.getByRole("button", { name: "Archived (1)" }).click();
  await page.getByRole("button", { name: "Delete Remote fixture" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("button", { name: /Archived \(/ })).toHaveCount(0);
  const snap = await page.evaluate(() => window.__closeFixture.snapshot());
  expect(snap.projectIds).toEqual(["local-project"]);
});
