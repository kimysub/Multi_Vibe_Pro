import { expect, test } from "./support/tauriHarness";
import { isolatedCatalog } from "./support/catalog";

test("root badge updates after editing and survives reload without renaming the project", async ({ uiApp }) => {
  await uiApp.open({ catalog: isolatedCatalog({ projectName: "한글 Project" }) });
  const page = uiApp.page;
  const badge = page.locator(".project-root-kind");
  await expect(badge).toHaveText("Unknown");
  for (const [path, kind] of [["C:\\work", "Windows"], ["Z:\\work", "Network"], ["relative", "Unknown"]]) {
    await page.getByRole("textbox", { name: "Working directory", exact: true }).fill(path);
    await page.getByRole("textbox", { name: "Working directory", exact: true }).press("Enter");
    await expect(badge).toHaveText(kind);
    await expect(badge).toHaveAttribute("title", `Root location: ${kind}\n${path}`);
    await expect(page.locator(".project-name")).toHaveText("한글 Project");
  }
  await page.reload();
  await expect(badge).toHaveText("Unknown");
  await expect(page.getByRole("textbox", { name: "Working directory", exact: true })).toHaveValue("relative");
});

test("WSL project context is distinct and badges fit a narrow sidebar", async ({ uiApp }) => {
  const catalog = isolatedCatalog({ projectName: "Long project name for overflow checking" });
  const project = { ...catalog.projects[0], shell: "wsl", root_directory: "/home/user/work" };
  await uiApp.page.setViewportSize({ width: 800, height: 600 });
  await uiApp.open({ catalog: { ...catalog, projects: [project] } });
  const toggle = uiApp.page.getByRole("button", { name: "Sidebar", exact: true });
  if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
  await expect(uiApp.page.locator(".project-root-kind")).toHaveText("WSL");
  await expect(uiApp.page.locator(".project-root-kind")).toBeVisible();
  expect(await uiApp.page.locator(".project-button").evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
});
