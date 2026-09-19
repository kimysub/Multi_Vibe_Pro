import { expect, test } from "./support/tauriHarness";
import { isolatedCatalog } from "./support/catalog";

test("save failure is visible and retry writes the latest snapshot once", async ({ uiApp }) => {
  await uiApp.open();
  await uiApp.queueSaveFailure("fixture disk unavailable");
  await uiApp.page.getByRole("button", { name: "Sidebar", exact: true }).click();
  const notice = uiApp.page.getByRole("status");
  await expect(notice.getByRole("button", { name: "Retry save", exact: true })).toBeVisible();
  let saves = (await uiApp.snapshot()).invokes.filter((entry) => entry.command === "save_catalog");
  expect(saves).toHaveLength(1);
  await notice.getByRole("button", { name: "Retry save", exact: true }).click();
  await expect(notice.getByRole("button", { name: "Retry save", exact: true })).toBeHidden();
  saves = (await uiApp.snapshot()).invokes.filter((entry) => entry.command === "save_catalog");
  expect(saves).toHaveLength(2);
});

test("catalog recovery requires an explicit preserving retry", async ({ uiApp }) => {
  await uiApp.open({
    loadRecovery: { reason: "corrupt", catalogPath: "C:\\ui-fixture\\catalog.json" },
  });
  const retry = uiApp.page.getByRole("button", { name: "Preserve original and retry", exact: true });
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(retry).toBeHidden();
  const saves = (await uiApp.snapshot()).invokes.filter((entry) => entry.command === "save_catalog");
  expect(saves).toHaveLength(1);
  expect(saves[0]?.allowRecoveryOverwrite).toBe(true);
});

test("compact layout never overwrites wide-window preferences", async ({ uiApp }) => {
  await uiApp.page.setViewportSize({ width: 800, height: 600 });
  await uiApp.open({
    catalog: isolatedCatalog({
      sidebarWidth: 520,
      filePanelWidth: 900,
      filePanelVisible: true,
    }),
  });
  await uiApp.page.reload();
  const snapshot = await uiApp.snapshot();
  expect(snapshot.catalog.sidebar_width).toBe(520);
  expect(snapshot.catalog.file_panel_width).toBe(900);
  expect(snapshot.catalog.file_panel_visible).toBe(true);
});
