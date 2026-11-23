import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { writeFile } from "node:fs/promises";

test.use({ viewport: { width: 1100, height: 850 }, trace: "on" });

async function capture(page: Page, info: TestInfo, phase: string): Promise<void> {
  const snapshot = await page.evaluate(() => window.__closeFixture.snapshot());
  const statePath = info.outputPath(`${phase}.json`);
  await writeFile(statePath, JSON.stringify(snapshot, null, 2));
  await page.screenshot({ path: info.outputPath(`${phase}.png`), fullPage: true, scale: "css" });
  await info.attach(`${phase}-state`, { path: statePath, contentType: "application/json" });
}

test.afterEach(async ({ page }, info) => {
  const receipt = await page.evaluate(() => window.__closeFixture.cleanup());
  await page.context().close();
  const path = info.outputPath("cleanup-receipt.json");
  await writeFile(path, JSON.stringify(receipt, null, 2));
  await info.attach("cleanup-receipt", { path, contentType: "application/json" });
  expect(receipt.activeBackendIds).toEqual([]);
  expect(receipt.remoteSessionIds).toEqual([]);
  expect(receipt.cleanupFinished).toBe(true);
});

test("project deletion retains the exact project on reap failure and retries the observed operation", async ({ page }, info) => {
  // Given an actual Sidebar + Workstation + Pane graph with two remote target panes and one fallback project.
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.routeWebSocket("**/*", (socket) => socket.close());
  await page.goto("/tests/manual/close-lifecycle-fixture.html");
  await page.evaluate(() => window.__closeFixture.startProjectDelete());
  await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().activeBackendIds)).toEqual([100, 101]);

  await page.getByRole("button", { name: "Project actions for Remote fixture" }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toContainText("Remote fixture");
  await expect(dialog).toContainText("persistent tmux");
  await expect(dialog).toContainText("fixture-user@fixture.invalid");
  await expect(dialog).not.toContainText("fixture-secret-never-render");

  // When the user confirms and one explicit remote reap rejects.
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();

  // Then catalog, arrangement, DOM, and router state remain, with a visible retry.
  await expect(page.getByRole("button", { name: "Retry delete", exact: true })).toBeVisible();
  const failed = await page.evaluate(() => window.__closeFixture.snapshot());
  expect(failed.projectIds).toEqual(["remote-project", "local-project"]);
  expect(failed.domIds).toEqual(expect.arrayContaining(["target", "target-two"]));
  expect(failed.closeCalls).toEqual([100, 101]);
  expect(failed.reapCalls).toEqual(["target", "target-two"]);
  expect(failed.activeBackendIds).toEqual([102]);
  expect(failed.projectDeleteError).toContain("Injected remote reap failure");
  expect(pageErrors).toEqual([]);
  await capture(page, info, "failure-retry-visible");

  // When retry is confirmed, a fresh observed reap completes without touching the fallback session.
  await page.getByRole("button", { name: "Retry delete", exact: true }).click();
  await expect(dialog).toHaveCount(1);
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Remote fixture", { exact: true })).toHaveCount(0);

  const complete = await page.evaluate(() => window.__closeFixture.snapshot());
  expect(complete.projectIds).toEqual(["local-project"]);
  expect(complete.selectedProjectId).toBe("local-project");
  expect(complete.domIds).toHaveLength(1);
  expect(complete.closeCalls).toEqual([100, 101]);
  expect(complete.reapCalls).toEqual(["target", "target-two", "target"]);
  expect(complete.activeBackendIds).toEqual([102]);
  expect(complete.remoteSessionIds).toEqual([]);
  expect(pageErrors).toEqual([]);
  await capture(page, info, "delete-complete");
});

test("pane confirmation stays pinned to its remote target and never exposes auth", async ({ page }) => {
  await page.routeWebSocket("**/*", (socket) => socket.close());
  await page.goto("/tests/manual/close-lifecycle-fixture.html");
  await page.evaluate(() => window.__closeFixture.start("reap-error"));
  await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().activeBackendIds)).toEqual([100, 101]);

  await page.locator('.pane[data-session-id="target"] .pane-close').click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toHaveAttribute("data-target-session-id", "target");
  await expect(dialog).toContainText("Session");
  await expect(dialog).toContainText("persistent tmux");
  await expect(dialog).toContainText("fixture@fixture.invalid");
  await expect(dialog).not.toContainText("fixture-only");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await page.evaluate(() => window.__closeFixture.snapshot().closeCalls)).toEqual([]);
});

test("final-project deletion rejects a pane added in flight and retries against the new exact set", async ({ page }, info) => {
  await page.routeWebSocket("**/*", (socket) => socket.close());
  await page.goto("/tests/manual/close-lifecycle-fixture.html");
  await page.evaluate(() => window.__closeFixture.startFinalProjectDelete());
  await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().activeBackendIds)).toEqual([100, 101]);

  await page.getByRole("button", { name: "Project actions for Local fixture" }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("local process");
  await dialog.getByRole("button", { name: "Delete", exact: true }).evaluate((button) => {
    button.click();
    button.click();
  });
  await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().closeCalls)).toEqual([100, 101]);

  await page.evaluate(() => window.__closeFixture.splitDuringProjectDelete());
  await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().activeBackendIds)).toEqual([100, 102]);
  await page.evaluate(() => window.__closeFixture.releaseClose());

  await expect(page.getByRole("button", { name: "Retry delete", exact: true })).toBeVisible();
  const changed = await page.evaluate(() => window.__closeFixture.snapshot());
  expect(changed.projectIds).toEqual(["local-project"]);
  expect(changed.projectDeleteError).toContain("changed while deletion was running");
  expect(changed.closeCalls).toEqual([100, 101]);
  await capture(page, info, "new-pane-retry-visible");

  await page.getByRole("button", { name: "Retry delete", exact: true }).click();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().projectDeleteStatus)).toBe("resolved");
  const complete = await page.evaluate(() => window.__closeFixture.snapshot());
  expect(complete.projectIds).toHaveLength(1);
  expect(complete.projectIds[0]).not.toBe("local-project");
  expect(complete.closeCalls).toEqual([100, 101, 102]);
  expect(complete.activeBackendIds).toEqual([103]);
  await capture(page, info, "final-project-delete-complete");
});

test("delete anyway removes a project whose remote reap keeps failing", async ({ page }, info) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.routeWebSocket("**/*", (socket) => socket.close());
  await page.goto("/tests/manual/close-lifecycle-fixture.html");
  await page.evaluate(() => window.__closeFixture.startProjectDelete());
  await page.evaluate(() => window.__closeFixture.failEveryReap());
  await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().activeBackendIds)).toEqual([100, 101]);

  // Given a confirmed delete whose reaps fail.
  await page.getByRole("button", { name: "Project actions for Remote fixture" }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("button", { name: "Delete anyway", exact: true })).toBeVisible();
  const failed = await page.evaluate(() => window.__closeFixture.snapshot());

  // When the user deletes anyway (no second confirmation).
  await page.getByRole("button", { name: "Delete anyway", exact: true }).click();

  // Then the project and its panes are gone and the fallback stays live.
  await expect(page.getByText("Remote fixture", { exact: true })).toHaveCount(0);
  const done = await page.evaluate(() => window.__closeFixture.snapshot());
  expect(done.projectIds).toEqual(["local-project"]);
  expect(done.selectedProjectId).toBe("local-project");
  expect(done.domIds).toHaveLength(1);
  expect(done.domIds).not.toEqual(expect.arrayContaining(["target", "target-two"]));
  expect(done.activeBackendIds).toEqual([102]);
  expect(done.projectDeleteStatus).toBe("resolved");
  expect(done.dialogCount).toBe(0);
  // "Anyway" never waits on remote cleanup again: no further reap is issued.
  expect(done.reapCalls).toEqual(failed.reapCalls);
  expect(pageErrors).toEqual([]);
  await capture(page, info, "deleted-anyway");
});

test("delete anyway on the final project also drops a pane added in flight", async ({ page }, info) => {
  await page.routeWebSocket("**/*", (socket) => socket.close());
  await page.goto("/tests/manual/close-lifecycle-fixture.html");
  await page.evaluate(() => window.__closeFixture.startFinalProjectDelete());
  await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().activeBackendIds)).toEqual([100, 101]);

  // Given a final-project delete that fails because a pane was added in flight.
  await page.getByRole("button", { name: "Project actions for Local fixture" }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().closeCalls)).toEqual([100, 101]);
  await page.evaluate(() => window.__closeFixture.splitDuringProjectDelete());
  await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().activeBackendIds)).toEqual([100, 102]);
  await page.evaluate(() => window.__closeFixture.releaseClose());
  await expect(page.getByRole("button", { name: "Delete anyway", exact: true })).toBeVisible();

  // When the user deletes anyway.
  await page.getByRole("button", { name: "Delete anyway", exact: true }).click();

  // Then every pane of the old project is gone (the in-flight one detached) and a fresh project replaces it.
  await expect.poll(() => page.evaluate(() => window.__closeFixture.snapshot().projectDeleteStatus)).toBe("resolved");
  const complete = await page.evaluate(() => window.__closeFixture.snapshot());
  expect(complete.projectIds).toHaveLength(1);
  expect(complete.projectIds[0]).not.toBe("local-project");
  expect(complete.selectedProjectId).toBe(complete.projectIds[0]);
  expect(complete.domIds).toHaveLength(1);
  expect(complete.closeCalls).toEqual([100, 101, 102]);
  expect(complete.activeBackendIds).toEqual([103]);
  await capture(page, info, "final-project-deleted-anyway");
});
