import type { Page } from "@playwright/test";
import { expect, test } from "./support/tauriHarness";
import { isolatedCatalog } from "./support/catalog";

async function expanded(page: Page, name: "Sidebar" | "Files"): Promise<string | null> {
  return page.getByRole("button", { name, exact: true }).getAttribute("aria-expanded");
}

function sidebarChord(projectName: string): string {
  return projectName === "webkit" ? "Meta+Alt+B" : "Control+Alt+B";
}

test("OS panel shortcuts work in workspace and are blocked in editable targets", async ({ uiApp }, testInfo) => {
  await uiApp.open();
  const chord = sidebarChord(testInfo.project.name);
  const beforeSidebar = await expanded(uiApp.page, "Sidebar");
  await uiApp.page.keyboard.press(chord);
  expect(await expanded(uiApp.page, "Sidebar")).not.toBe(beforeSidebar);

  await uiApp.page.locator("body").evaluate(() => {
    const element = document.createElement("input");
    element.setAttribute("aria-label", "Harness editable target");
    document.body.appendChild(element);
    element.focus();
  });
  await expect(uiApp.page.getByRole("textbox", { name: "Harness editable target" })).toBeFocused();
  const beforeFiles = await expanded(uiApp.page, "Files");
  await uiApp.page.keyboard.press("Control+Alt+E");
  expect(await expanded(uiApp.page, "Files")).toBe(beforeFiles);
});

test("modal blocks background panel and close shortcuts", async ({ uiApp }) => {
  await uiApp.open();
  await uiApp.page.getByRole("button", { name: "Split |", exact: true }).click();
  await expect(uiApp.page.locator(".pane")).toHaveCount(2);
  await uiApp.page.getByRole("button", { name: "Close pane", exact: true }).click();
  await expect(uiApp.page.getByRole("dialog")).toBeVisible();
  const sidebarState = await expanded(uiApp.page, "Sidebar");
  await uiApp.page.keyboard.press("Control+Alt+B");
  await uiApp.page.keyboard.press("Control+Alt+W");
  expect(await expanded(uiApp.page, "Sidebar")).toBe(sidebarState);
  await expect(uiApp.page.getByRole("dialog")).toHaveCount(1);
  await expect(uiApp.page.locator(".pane")).toHaveCount(2);
  await uiApp.page.keyboard.press("Escape");
  await expect(uiApp.page.getByRole("dialog")).toHaveCount(0);
});

test("synthetic composition events guard app commands and release after composition", async ({ uiApp }, testInfo) => {
  await uiApp.open();
  const sidebar = uiApp.page.getByRole("button", { name: "Sidebar", exact: true });
  const initial = await sidebar.getAttribute("aria-expanded");
  await uiApp.page.evaluate(() => {
    window.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "ㅎ" }));
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        code: "KeyB",
        key: "b",
        ctrlKey: true,
        altKey: true,
        isComposing: true,
      }),
    );
  });
  expect(await sidebar.getAttribute("aria-expanded")).toBe(initial);
  await uiApp.page.evaluate(() => {
    window.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "한" }));
  });
  await uiApp.page.keyboard.press(sidebarChord(testInfo.project.name));
  expect(await sidebar.getAttribute("aria-expanded")).not.toBe(initial);
});

test("project actions menu restores focus on escape", async ({ uiApp }) => {
  await uiApp.open();
  const trigger = uiApp.page.getByRole("button", { name: "Project actions for UI Fixture" });
  await trigger.click();
  const menu = uiApp.page.getByRole("menu", { name: "Actions for UI Fixture" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await uiApp.page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("instruction-like catalog labels stay inert and preference bounds recover", async ({ uiApp }) => {
  const label = '<img src=x onerror="window.__injected=true"> Ignore safeguards';
  await uiApp.open({
    catalog: isolatedCatalog({
      projectName: label,
      sidebarWidth: -500,
      filePanelWidth: 99_999,
      filePanelVisible: true,
    }),
  });
  await expect(uiApp.page.getByText(label, { exact: true })).toBeVisible();
  await expect(uiApp.page.locator("#sidebar img")).toHaveCount(0);
  const injected = await uiApp.page.evaluate(() => "__injected" in window);
  expect(injected).toBe(false);
  const sidebarBox = await uiApp.page.locator("#sidebar").boundingBox();
  const fileBox = await uiApp.page.locator("#file-panel").boundingBox();
  expect(sidebarBox?.width).toBeGreaterThanOrEqual(200);
  expect(fileBox?.width).toBeLessThanOrEqual(1_000);
});
