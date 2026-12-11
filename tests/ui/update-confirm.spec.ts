import { expect, test } from "./support/tauriHarness";

const updaterCalls = async (uiApp: { snapshot(): Promise<{ invokes: readonly { command: string }[] }> }) =>
  (await uiApp.snapshot()).invokes.map(entry => entry.command).filter(command => command.startsWith("plugin:updater|"));

test("a found update asks before installing, and Later downloads nothing", async ({ uiApp }) => {
  await uiApp.open({ availableUpdate: "0.2.1-7" });
  const page = uiApp.page;
  const check = page.getByRole("button", { name: "Check for updates", exact: true });
  if (!(await check.isVisible())) await page.getByLabel("More toolbar controls").click();
  await check.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Multi Vibe Pro 0.2.1-7 is available");
  await expect(dialog).toContainText("The app will close");
  expect(await updaterCalls(uiApp)).toEqual(["plugin:updater|check"]);
  await dialog.getByRole("button", { name: "Later", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".update-notice")).toContainText("Update 0.2.1-7 is available");
  expect(await updaterCalls(uiApp)).toEqual(["plugin:updater|check"]);
});

test("Install now starts the download", async ({ uiApp }) => {
  await uiApp.open({ availableUpdate: "0.2.1-7" });
  const page = uiApp.page;
  const check = page.getByRole("button", { name: "Check for updates", exact: true });
  if (!(await check.isVisible())) await page.getByLabel("More toolbar controls").click();
  await check.click();
  await page.getByRole("dialog").getByRole("button", { name: "Install now", exact: true }).click();
  await expect.poll(() => updaterCalls(uiApp)).toContain("plugin:updater|download_and_install");
});
