import type { Locator } from "@playwright/test";
import { expect, test, type UiApp } from "./support/tauriHarness";

async function splitTo(app: UiApp, count: 2 | 4): Promise<void> {
  const split = app.page.getByRole("button", { name: "Split |", exact: true });
  while ((await app.page.locator(".pane").count()) < count) await split.click();
  await expect(app.page.locator(".pane")).toHaveCount(count);
}

async function confirmClose(app: UiApp): Promise<void> {
  const dialog = app.page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await dialog.getByRole("button", { name: "Close pane", exact: true }).click();
}

async function cancelClose(app: UiApp): Promise<void> {
  const dialog = app.page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
}

async function activePane(app: UiApp): Promise<Locator> {
  const focusedId = await app.page.locator(".pane:focus-within").getAttribute("data-session-id");
  if (focusedId !== null) return app.page.locator(`.pane[data-session-id="${focusedId}"]`);
  return app.page.locator(".pane").last();
}

test("one pane explains the close policy instead of accepting a no-op", async ({ uiApp }) => {
  await uiApp.open();
  const toolbarClose = uiApp.page.getByRole("button", { name: "Close pane", exact: true });
  await expect(toolbarClose).toBeDisabled();
  await expect(toolbarClose).toHaveAttribute("aria-describedby");
  await expect(uiApp.page.locator(".pane-close")).toBeDisabled();
  expect(await uiApp.closeCalls()).toHaveLength(0);
});

test("cancel and confirm are consistent for toolbar, pane control, and shortcut", async ({ uiApp }) => {
  await uiApp.open();
  await splitTo(uiApp, 2);
  const toolbarClose = uiApp.page.getByRole("button", { name: "Close pane", exact: true });
  await toolbarClose.click();
  await cancelClose(uiApp);
  await expect(uiApp.page.locator(".pane")).toHaveCount(2);
  expect(await uiApp.closeCalls()).toHaveLength(0);

  await toolbarClose.click();
  await confirmClose(uiApp);
  await expect(uiApp.page.locator(".pane")).toHaveCount(1);
  expect(await uiApp.closeCalls()).toHaveLength(1);

  await splitTo(uiApp, 2);
  await (await activePane(uiApp)).getByRole("button", { name: /^Close pane / }).click();
  await confirmClose(uiApp);
  await expect(uiApp.page.locator(".pane")).toHaveCount(1);

  await splitTo(uiApp, 2);
  await uiApp.page.keyboard.press("Control+Alt+W");
  await confirmClose(uiApp);
  await expect(uiApp.page.locator(".pane")).toHaveCount(1);
  expect(await uiApp.closeCalls()).toHaveLength(3);
});

test("inactive pane close stays anchored through focus changes and double click", async ({ uiApp }) => {
  await uiApp.open();
  await splitTo(uiApp, 4);
  const panes = uiApp.page.locator(".pane");
  const target = panes.first();
  const targetId = await target.getAttribute("data-session-id");
  expect(targetId).not.toBeNull();
  const targetButton = target.getByRole("button", { name: /^Close pane / });
  await targetButton.dblclick();
  await expect(uiApp.page.getByRole("dialog")).toHaveCount(1);
  await panes.last().dispatchEvent("mousedown", { button: 0 });
  await confirmClose(uiApp);
  await expect(uiApp.page.locator(".pane")).toHaveCount(3);
  await expect(uiApp.page.locator(`.pane[data-session-id="${targetId ?? "missing"}"]`)).toHaveCount(0);
  expect(await uiApp.closeCalls()).toHaveLength(1);
});

test("simultaneous destructive intents do not share one confirmation result", async ({ uiApp }) => {
  await uiApp.open();
  await splitTo(uiApp, 2);
  const panes = uiApp.page.locator(".pane");
  const first = panes.first();
  const second = panes.last();
  const firstId = await first.getAttribute("data-session-id");
  const secondId = await second.getAttribute("data-session-id");
  if (firstId === null || secondId === null) throw new TypeError("pane ids are required");

  await first.getByRole("button", { name: /^Close pane / }).click();
  const dialog = uiApp.page.getByRole("dialog");
  await expect(dialog).toHaveAttribute("data-target-session-id", firstId);
  await second.getByRole("button", { name: /^Close pane / }).evaluate((element) => {
    if (!(element instanceof HTMLButtonElement)) throw new TypeError("close control must be a button");
    element.click();
  });
  await dialog.getByRole("button", { name: "Close pane", exact: true }).click();
  await expect(uiApp.page.locator(`.pane[data-session-id="${firstId}"]`)).toHaveCount(0);
  await expect(uiApp.page.locator(`.pane[data-session-id="${secondId}"]`)).toHaveCount(1);
  expect(await uiApp.closeCalls()).toHaveLength(1);
});

test("zoomed pane closes only after confirmation", async ({ uiApp }) => {
  await uiApp.open();
  await splitTo(uiApp, 2);
  const zoom = uiApp.page.getByRole("button", { name: /^(Zoom|Restore)$/ });
  await zoom.click();
  await expect(zoom).toHaveAccessibleName("Restore");
  await uiApp.page.getByRole("button", { name: "Close pane", exact: true }).click();
  await confirmClose(uiApp);
  await expect(uiApp.page.locator(".pane")).toHaveCount(1);
});

test("inactive four-pane close remains hit-testable with pin and reconnect banner", async ({ uiApp }) => {
  await uiApp.open();
  await splitTo(uiApp, 4);
  const target = uiApp.page.locator('.pane[data-session-id="pane-1"]');
  await uiApp.page.getByLabel("New ToDo").fill("fixture pin");
  await uiApp.page.getByRole("button", { name: "Add", exact: true }).click();
  const todo = uiApp.page.locator(".todo-row", { hasText: "fixture pin" });
  const targetBox = await target.boundingBox();
  if (targetBox === null) throw new TypeError("target pane must have a bounding box");
  await todo.hover();
  await uiApp.page.mouse.down();
  await uiApp.page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, {
    steps: 4,
  });
  await uiApp.page.mouse.up();
  await expect(target.locator(".pane-pin-chip")).toBeVisible();
  await uiApp.emitClosed(100);
  await expect(target.locator(".reconnect-banner")).toBeVisible();
  const close = target.getByRole("button", { name: /^Close pane / });
  const isTopHit = await close.evaluate((button) => {
    const box = button.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return hit === button || (hit !== null && button.contains(hit));
  });
  expect(isTopHit).toBe(true);
  await close.click();
  await expect(uiApp.page.getByRole("dialog")).toHaveCount(0);
  await expect(target).toHaveCount(0);
  await expect(uiApp.page.locator(".pane")).toHaveCount(3);
});

test("twenty browser create-close cycles leave one pane and one backend session", async ({ uiApp }) => {
  test.setTimeout(60_000);
  await uiApp.open();
  const originalId = await uiApp.page.locator(".pane").getAttribute("data-session-id");
  for (let iteration = 0; iteration < 20; iteration += 1) {
    await uiApp.page.getByRole("button", { name: "Split |", exact: true }).click();
    await expect(uiApp.page.locator(".pane")).toHaveCount(2);
    await uiApp.page.getByRole("button", { name: "Close pane", exact: true }).click();
    await uiApp.page.getByRole("dialog").getByRole("button", { name: "Close pane", exact: true }).click();
    await expect(uiApp.page.locator(".pane")).toHaveCount(1);
  }
  expect(await uiApp.page.locator(".pane").getAttribute("data-session-id")).toBe(originalId);
  const snapshot = await uiApp.snapshot();
  expect(snapshot.liveBackendIds).toEqual([100]);
  expect(snapshot.invokes.filter((entry) => entry.command === "close")).toHaveLength(20);
});
