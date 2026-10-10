import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Page, TestInfo } from "@playwright/test";
import { expect, test } from "./support/tauriHarness";

async function capture(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const directory = path.resolve(".omo/evidence/windows-ui/screenshots", testInfo.project.name);
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: path.join(directory, `${name}.png`), fullPage: true });
}

test("sidebar forms, project menu, ToDos, and diagnostics expose keyboard semantics", async ({ uiApp }, testInfo) => {
  await uiApp.open();
  const page = uiApp.page;
  const trigger = page.getByRole("button", { name: "Project actions for UI Fixture" });

  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("menu", { name: "Actions for UI Fixture" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.locator("#center").click({ position: { x: 40, y: 40 } });
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toBeFocused();

  await page.getByRole("button", { name: "+ New" }).click();
  await page.getByRole("button", { name: "Local PowerShell", exact: true }).click();
  const name = page.getByLabel("Name (optional)");
  await name.fill("Unsubmitted name");
  await trigger.click();
  await expect(name).toHaveValue("Unsubmitted name");
  await capture(page, testInfo, "accessibility-menu-and-form");
  await page.keyboard.press("Escape");

  const compositionEnterPrevented = await name.evaluate((input) => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "한" }));
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    input.dispatchEvent(enter);
    return enter.defaultPrevented;
  });
  expect(compositionEnterPrevented).toBe(true);

  const todo = page.getByLabel("New ToDo");
  await todo.fill("Keyboard review");
  await page.getByRole("button", { name: "Add" }).click();
  await expect(page.getByRole("checkbox", { name: "Keyboard review" })).toBeVisible();

  const diagnostics = page.getByRole("button", { name: "Focused pane I/O diagnostics" });
  await expect(diagnostics).toHaveAttribute("type", "button");
});

test("project dialogs restore menu-trigger focus after cancel", async ({ uiApp }, testInfo) => {
  await uiApp.open();
  const page = uiApp.page;
  const trigger = page.getByRole("button", { name: "Project actions for UI Fixture" });
  await trigger.click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await expect(page.getByRole("dialog", { name: "Rename project" })).toBeVisible();
  await expect(page.getByLabel("Project name")).toHaveValue("UI Fixture");
  await capture(page, testInfo, "accessibility-rename-dialog");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(trigger).toBeFocused();

  await trigger.click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(page.getByRole("dialog", { name: "Delete project" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(trigger).toBeFocused();
});

test("FilePanel returns Tab to the DOM and applies the Escape/IME priority", async ({ uiApp }) => {
  await uiApp.page.setViewportSize({ width: 1280, height: 720 });
  await uiApp.open();
  const page = uiApp.page;
  const files = page.getByRole("button", { name: "Files", exact: true });
  await files.click();
  const panel = page.locator("#file-panel");
  await panel.focus();
  await page.keyboard.press("Tab");
  await expect(panel).not.toBeFocused();

  await panel.focus();
  await page.keyboard.press("?");
  await expect(page.locator(".lg-overlay")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".lg-overlay")).toBeHidden();
  await expect(panel).toBeFocused();

  await page.keyboard.press("/");
  const filter = page.getByPlaceholder("filter… (Esc to clear)");
  await page.keyboard.press("Escape");
  await expect(filter).toBeHidden();
  await expect(panel).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(files).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".xterm-helper-textarea")).toBeFocused();

  await panel.focus();
  await page.keyboard.press("/");
  const postCompositionEnterPrevented = await filter.evaluate((input) => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "한" }));
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    input.dispatchEvent(enter);
    return enter.defaultPrevented;
  });
  expect(postCompositionEnterPrevented).toBe(true);
  await expect(filter).toBeFocused();
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 800, height: 600 });
  await expect(panel).toHaveClass(/drawer-open/);
  await panel.focus();
  await page.keyboard.press("Escape");
  await expect(files).toHaveAttribute("aria-expanded", "false");
  await expect(files).toBeFocused();
});
