import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Locator, Page, TestInfo } from "@playwright/test";
import { expect, test } from "./support/tauriHarness";

const viewports = [
  { width: 800, height: 600 },
  { width: 1024, height: 768 },
  { width: 1280, height: 720 },
] as const;

async function setExpanded(button: Locator, expanded: boolean): Promise<void> {
  if ((await button.getAttribute("aria-expanded")) !== String(expanded)) await button.click();
  await expect(button).toHaveAttribute("aria-expanded", String(expanded));
}

async function paneIds(page: Page): Promise<readonly string[]> {
  return page.locator(".pane").evaluateAll((panes) =>
    panes.map((pane) => pane.getAttribute("data-session-id") ?? "missing"),
  );
}

async function capture(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const directory = path.resolve(".omo/evidence/windows-ui/screenshots", testInfo.project.name);
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: path.join(directory, `${name}.png`), fullPage: true });
}

for (const viewport of viewports) {
  test(`${viewport.width}x${viewport.height} keeps essential controls reachable`, async ({ uiApp }, testInfo) => {
    await uiApp.page.setViewportSize(viewport);
    await uiApp.open();
    const sidebar = uiApp.page.getByRole("button", { name: "Sidebar", exact: true });
    const files = uiApp.page.getByRole("button", { name: "Files", exact: true });
    const closePane = uiApp.page.getByRole("button", { name: "Close pane", exact: true });
    await expect(sidebar).toBeVisible();
    await expect(files).toBeVisible();
    await expect(closePane).toBeVisible();
    await setExpanded(files, true);
    await expect(uiApp.page.getByRole("button", { name: "Close Files panel" })).toBeVisible();
    const centerBox = await uiApp.page.locator("#center").boundingBox();
    expect(centerBox).not.toBeNull();
    if (centerBox === null) throw new TypeError("center must have a bounding box");
    expect(centerBox.width).toBeGreaterThanOrEqual(300);
    await capture(uiApp.page, testInfo, `layout-${viewport.width}x${viewport.height}`);
  });
}

test("four visibility states preserve pane identity across twenty toggles", async ({ uiApp }, testInfo) => {
  await uiApp.page.setViewportSize({ width: 1280, height: 720 });
  await uiApp.open();
  const sidebar = uiApp.page.getByRole("button", { name: "Sidebar", exact: true });
  const files = uiApp.page.getByRole("button", { name: "Files", exact: true });
  const originalIds = await paneIds(uiApp.page);
  for (const sidebarVisible of [false, true]) {
    for (const filesVisible of [false, true]) {
      await setExpanded(sidebar, sidebarVisible);
      await setExpanded(files, filesVisible);
      expect(await paneIds(uiApp.page)).toEqual(originalIds);
      await capture(uiApp.page, testInfo, `state-sidebar-${sidebarVisible}-files-${filesVisible}`);
    }
  }
  for (let index = 0; index < 20; index += 1) await sidebar.click();
  expect(await paneIds(uiApp.page)).toEqual(originalIds);
  const snapshot = await uiApp.snapshot();
  expect(snapshot.liveBackendIds).toEqual([100]);
});

test("drawer escape restores focus and preferences survive reload", async ({ uiApp }) => {
  await uiApp.page.setViewportSize({ width: 800, height: 600 });
  await uiApp.open();
  const files = uiApp.page.getByRole("button", { name: "Files", exact: true });
  await files.click();
  await expect(files).toHaveAttribute("aria-expanded", "true");
  await uiApp.page.keyboard.press("Escape");
  await expect(files).toHaveAttribute("aria-expanded", "false");
  await expect(files).toBeFocused();
  await files.click();
  await uiApp.page.reload();
  await expect(uiApp.page.getByRole("button", { name: "Files", exact: true })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
});

test("pointer cancellation ends sidebar resize without committing later motion", async ({ uiApp }) => {
  await uiApp.page.setViewportSize({ width: 1280, height: 720 });
  await uiApp.open();
  const resizer = uiApp.page.getByRole("separator", { name: "Resize Sidebar" });
  const before = await uiApp.page.locator("#sidebar").boundingBox();
  expect(before).not.toBeNull();
  if (before === null) throw new TypeError("sidebar must have a bounding box");
  await resizer.dispatchEvent("pointerdown", { pointerId: 7, button: 0, clientX: before.width });
  await resizer.dispatchEvent("pointermove", { pointerId: 7, clientX: before.width + 80 });
  await resizer.dispatchEvent("pointercancel", { pointerId: 7 });
  const cancelled = await uiApp.page.locator("#sidebar").boundingBox();
  expect(cancelled).not.toBeNull();
  await resizer.dispatchEvent("pointermove", { pointerId: 7, clientX: before.width + 180 });
  const after = await uiApp.page.locator("#sidebar").boundingBox();
  expect(after?.width).toBe(cancelled?.width);
});

test("Files resize cancels on pointercancel and lost capture", async ({ uiApp }) => {
  await uiApp.page.setViewportSize({ width: 1280, height: 720 });
  await uiApp.open();
  await uiApp.page.getByRole("button", { name: "Files", exact: true }).click();
  const panel = uiApp.page.locator("#file-panel");
  const resizer = uiApp.page.getByRole("separator", { name: "Resize Files panel" });
  const before = await panel.boundingBox();
  if (before === null) throw new TypeError("Files panel must have a bounding box");

  for (const endEvent of ["pointercancel", "lostpointercapture"] as const) {
    await resizer.dispatchEvent("pointerdown", { pointerId: 11, button: 0, clientX: before.x });
    await resizer.dispatchEvent("pointermove", { pointerId: 11, clientX: before.x - 80 });
    await resizer.dispatchEvent(endEvent, { pointerId: 11 });
    const cancelled = await panel.boundingBox();
    await resizer.dispatchEvent("pointermove", { pointerId: 11, clientX: before.x - 180 });
    const after = await panel.boundingBox();
    expect(cancelled?.width).toBe(before.width);
    expect(after?.width).toBe(before.width);
  }
});
