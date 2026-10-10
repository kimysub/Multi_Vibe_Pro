import { expect, test, type UiApp } from "./support/tauriHarness";

async function split(app: UiApp): Promise<void> {
  await app.page.getByRole("button", { name: "Split |", exact: true }).click();
  await expect(app.page.locator(".pane")).toHaveCount(2);
}

async function requestToolbarClose(app: UiApp): Promise<void> {
  await app.page.getByRole("button", { name: "Close pane", exact: true }).click();
  const dialog = app.page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Close pane", exact: true }).click();
}

async function focusedPaneId(app: UiApp): Promise<string> {
  const focused = app.page.locator(".pane:focus-within");
  const id = await focused.getAttribute("data-session-id");
  if (id === null) throw new TypeError("focused pane must expose data-session-id");
  return id;
}

test("a close delayed beyond five seconds remains visible and runs once", async ({ uiApp }) => {
  await uiApp.open();
  await split(uiApp);
  const targetId = await focusedPaneId(uiApp);
  const target = uiApp.page.locator(`.pane[data-session-id="${targetId}"]`);
  await uiApp.queueCloseDelay();
  await requestToolbarClose(uiApp);
  await expect(target).toHaveClass(/pane-closing/);
  expect(await uiApp.closeCalls()).toHaveLength(1);
  await expect(target.locator(".pane-close-status")).toContainText("delayed", { timeout: 6_500 });
  await uiApp.finishDelayedClose();
  await expect(target).toHaveCount(0);
  expect(await uiApp.closeCalls()).toHaveLength(1);
});

test("close failure stays observable and retry starts one new operation", async ({ uiApp }) => {
  await uiApp.open();
  await split(uiApp);
  const targetId = await focusedPaneId(uiApp);
  const target = uiApp.page.locator(`.pane[data-session-id="${targetId}"]`);
  await uiApp.queueCloseFailure("fixture close failure");
  await requestToolbarClose(uiApp);
  await expect(target).toHaveClass(/pane-close-error/);
  expect(await uiApp.closeCalls()).toHaveLength(1);
  await target.getByRole("button", { name: "Retry close", exact: true }).click();
  await expect(target).toHaveCount(0);
  expect(await uiApp.closeCalls()).toHaveLength(2);
});

test("closing during a pending spawn reclaims the late backend session", async ({ uiApp }) => {
  await uiApp.open({ delayFirstSpawn: true });
  await split(uiApp);
  const first = uiApp.page.locator('.pane[data-session-id="pane-1"]');
  await first.getByRole("button", { name: /^Close pane / }).click();
  const dialog = uiApp.page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Close pane", exact: true }).click();
  await expect(first).toHaveClass(/pane-closing/);
  await uiApp.finishDelayedSpawn();
  await expect(first).toHaveCount(0);
  const snapshot = await uiApp.snapshot();
  expect(snapshot.liveBackendIds).toEqual([101]);
  expect(snapshot.invokes.filter((entry) => entry.command === "close" && entry.id === 100)).toHaveLength(1);
});

test("closing during reconnect reclaims the reconnect spawn separately", async ({ uiApp }) => {
  await uiApp.open();
  await split(uiApp);
  const first = uiApp.page.locator('.pane[data-session-id="pane-1"]');
  await uiApp.queueSpawnDelay();
  await uiApp.emitClosed(100);
  await first.getByRole("button", { name: "Reconnect", exact: true }).click();
  await first.getByRole("button", { name: /^Close pane / }).click();
  await uiApp.page.getByRole("dialog").getByRole("button", { name: "Close pane", exact: true }).click();
  await expect(first).toHaveClass(/pane-closing/);
  await uiApp.finishDelayedSpawn();
  await expect(first).toHaveCount(0);
  const snapshot = await uiApp.snapshot();
  expect(snapshot.liveBackendIds).toEqual([101]);
  expect(snapshot.invokes.filter((entry) => entry.command === "close" && entry.id === 102)).toHaveLength(1);
});

test("twenty browser reconnect cycles preserve pane identity without backend accumulation", async ({ uiApp }) => {
  test.setTimeout(60_000);
  await uiApp.open();
  await split(uiApp);
  const first = uiApp.page.locator('.pane[data-session-id="pane-1"]');
  const paneIds = await uiApp.page.locator(".pane").evaluateAll((panes) =>
    panes.map((pane) => pane.getAttribute("data-session-id")),
  );
  let backendId = 100;
  for (let iteration = 0; iteration < 20; iteration += 1) {
    await uiApp.emitClosed(backendId);
    await first.getByRole("button", { name: "Reconnect", exact: true }).click();
    backendId = 102 + iteration;
    await expect.poll(async () => (await uiApp.snapshot()).liveBackendIds).toEqual([101, backendId]);
  }
  expect(await uiApp.page.locator(".pane").evaluateAll((panes) =>
    panes.map((pane) => pane.getAttribute("data-session-id")),
  )).toEqual(paneIds);
  expect((await uiApp.snapshot()).invokes.filter((entry) => entry.command === "spawn")).toHaveLength(22);
});
