import { expect, test, type Page } from "@playwright/test";

// The real TransferDialog over the in-memory backend in
// tests/manual/transfer-fixture.ts (no SSH, no native code).

const LOCAL = "/Users/me";
const REMOTE = "/home/tester";

let pageErrors: string[] = [];

test.beforeEach(({ page }) => {
  pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
});

test.afterEach(() => {
  expect(pageErrors).toEqual([]);
});

async function openPopup(page: Page, remoteStart = "~/proj"): Promise<void> {
  await page.goto("/tests/manual/transfer-fixture.html");
  await page.waitForFunction(() => typeof window.__transferFixture?.open === "function");
  await page.evaluate((start) => window.__transferFixture.open(start), remoteStart);
  await expect(page.getByRole("dialog", { name: /File transfer with tester@devbox/ })).toBeVisible();
  await expect(pane(page, "local").getByRole("option").first()).toBeVisible();
}

function pane(page: Page, side: "local" | "remote") {
  return page.locator(`.transfer-pane[data-side="${side}"]`);
}

function row(page: Page, side: "local" | "remote", name: string) {
  return pane(page, side).locator(`.transfer-row[data-name="${name}"]`);
}

function path(page: Page, side: "local" | "remote") {
  return pane(page, side).locator(".transfer-path");
}

const read = (page: Page, side: "local" | "remote", p: string) =>
  page.evaluate(([s, x]) => window.__transferFixture.read(s as "local" | "remote", x), [side, p]);
const starts = (page: Page) => page.evaluate(() => window.__transferFixture.starts());

test("opens on the local home and the project folder, and Esc closes back to the terminal", async ({ page }) => {
  await openPopup(page);
  await expect(path(page, "local")).toHaveValue(LOCAL);
  await expect(path(page, "remote")).toHaveValue(`${REMOTE}/proj`);
  await expect(pane(page, "local").getByRole("option")).toHaveText(["photos/", "notes.txt5 B", "report.pdf2.0 KB", "한글 문서.txt2 B"]);
  await expect(pane(page, "remote").getByRole("option")).toHaveText(["main.rs12 B", "README.md6 B"]);
  await expect(page.getByRole("button", { name: "Upload →" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "← Download" })).toBeDisabled();

  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("#fixture-focus-target")).toBeFocused();
  expect(await page.evaluate(() => window.__transferFixture.isOpen())).toBe(false);
});

test("a project folder missing on the host falls back to the remote home", async ({ page }) => {
  await openPopup(page, "/srv/does-not-exist");
  await expect(path(page, "remote")).toHaveValue(REMOTE);
  await expect(row(page, "remote", "proj")).toBeVisible();
  expect(await page.evaluate(() => window.__transferFixture.lists())).toContain("ssh:/srv/does-not-exist");
});

test("folders open by double click, Enter, path entry, and go up by Backspace or the arrow", async ({ page }) => {
  await openPopup(page);
  await row(page, "local", "photos").dblclick();
  await expect(path(page, "local")).toHaveValue(`${LOCAL}/photos`);
  await expect(pane(page, "local").getByRole("option")).toHaveText(["cat.png300 B", "dog.png500 B"]);
  await pane(page, "local").locator(".transfer-list").press("Backspace");
  await expect(path(page, "local")).toHaveValue(LOCAL);

  await pane(page, "remote").locator(".transfer-list").focus();
  await page.getByRole("button", { name: "Remote: parent folder" }).click();
  await expect(path(page, "remote")).toHaveValue(REMOTE);
  await row(page, "remote", "proj").click();
  await pane(page, "remote").locator(".transfer-list").press("Enter");
  await expect(path(page, "remote")).toHaveValue(`${REMOTE}/proj`);

  await path(page, "remote").fill("/");
  await path(page, "remote").press("Enter");
  await expect(path(page, "remote")).toHaveValue("/");
  await expect(page.getByRole("button", { name: "Remote: parent folder" })).toBeDisabled();

  await path(page, "remote").fill("/nope");
  await path(page, "remote").press("Enter");
  await expect(pane(page, "remote").locator(".transfer-pane-status")).toHaveText(/cannot read \/nope/);
  await expect(path(page, "remote")).toHaveValue("/");
});

test("click, Ctrl/Cmd+click, Shift+click and Ctrl/Cmd+A select rows", async ({ page }) => {
  await openPopup(page);
  const selected = pane(page, "local").locator('[aria-selected="true"]');
  await row(page, "local", "notes.txt").click();
  await row(page, "local", "한글 문서.txt").click({ modifiers: ["Shift"] });
  await expect(selected).toHaveText(["notes.txt5 B", "report.pdf2.0 KB", "한글 문서.txt2 B"]);
  await row(page, "local", "report.pdf").click({ modifiers: ["ControlOrMeta"] });
  await expect(selected).toHaveText(["notes.txt5 B", "한글 문서.txt2 B"]);
  // The cursor is on report.pdf (the last click): ↑ moves to notes.txt alone,
  // Shift+↑ then extends to photos.
  await pane(page, "local").locator(".transfer-list").press("ArrowUp");
  await expect(selected).toHaveText(["notes.txt5 B"]);
  await pane(page, "local").locator(".transfer-list").press("Shift+ArrowUp");
  await expect(selected).toHaveText(["photos/", "notes.txt5 B"]);
  await pane(page, "local").locator(".transfer-list").press("ControlOrMeta+a");
  await expect(selected).toHaveCount(4);
  await expect(pane(page, "local").locator(".transfer-pane-status")).toHaveText("4 items · 4 selected");
  await expect(page.getByRole("button", { name: "Upload →" })).toBeEnabled();
});

test("Ctrl/Cmd+C then Ctrl/Cmd+V in the other pane uploads, and pasting in the same pane does nothing", async ({ page }) => {
  await openPopup(page);
  await row(page, "local", "photos").click();
  await row(page, "local", "notes.txt").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("ControlOrMeta+c");
  await expect(page.locator(".transfer-notice")).toHaveText("Copied 2 items — paste in the Remote pane.");

  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator(".transfer-notice")).toHaveText(/Paste in the other pane/);
  expect(await starts(page)).toEqual([]);

  await pane(page, "remote").locator(".transfer-list").click();
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator(".transfer-progress-text")).toHaveText("Copied 3 files.");
  const [request] = await starts(page);
  expect(request).toMatchObject({
    direction: "upload",
    sources: [`${LOCAL}/photos`, `${LOCAL}/notes.txt`],
    destDir: `${REMOTE}/proj`,
    conflict: "overwrite",
    ssh: { host: "devbox", username: "tester" },
  });
  expect(await read(page, "remote", `${REMOTE}/proj/photos/dog.png`)).toBe("d".repeat(500));
  await expect(row(page, "remote", "photos")).toBeVisible();
  await expect(row(page, "remote", "notes.txt")).toBeVisible();
});

test("the copy keeps its source folder even after navigating away", async ({ page }) => {
  await openPopup(page);
  await row(page, "local", "notes.txt").click();
  await page.keyboard.press("ControlOrMeta+c");
  await row(page, "local", "photos").dblclick();
  await pane(page, "remote").locator(".transfer-list").click();
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator(".transfer-progress-text")).toHaveText("Copied 1 file.");
  expect((await starts(page))[0].sources).toEqual([`${LOCAL}/notes.txt`]);
});

test("← Download copies the remote selection into the local folder", async ({ page }) => {
  await openPopup(page);
  await row(page, "remote", "README.md").click();
  await page.getByRole("button", { name: "← Download" }).click();
  await expect(page.locator(".transfer-progress-text")).toHaveText("Copied 1 file.");
  expect(await read(page, "local", `${LOCAL}/README.md`)).toBe("# proj");
  await expect(row(page, "local", "README.md")).toBeVisible();
  expect((await starts(page))[0]).toMatchObject({ direction: "download", destDir: LOCAL });
});

test("dragging rows onto the other pane copies them", async ({ page }) => {
  await openPopup(page);
  await row(page, "remote", "main.rs").dragTo(pane(page, "local").locator(".transfer-list"));
  await expect(page.locator(".transfer-progress-text")).toHaveText("Copied 1 file.");
  expect(await read(page, "local", `${LOCAL}/main.rs`)).toBe("fn main() {}");

  // A drop back onto the source pane is not a transfer.
  await row(page, "local", "notes.txt").dragTo(pane(page, "local").locator(".transfer-list"));
  expect(await starts(page)).toHaveLength(1);
});

test("an existing name asks first: Skip existing, Overwrite, or Cancel", async ({ page }) => {
  await openPopup(page, "~");
  await row(page, "local", "notes.txt").click();
  await row(page, "local", "report.pdf").click({ modifiers: ["ControlOrMeta"] });

  await page.getByRole("button", { name: "Upload →" }).click();
  const conflict = page.locator(".transfer-conflict");
  await expect(conflict).toContainText(`1 item already exists in ${REMOTE}: notes.txt`);
  await expect(page.getByRole("button", { name: "Upload →" })).toBeDisabled();
  await conflict.getByRole("button", { name: "Cancel" }).click();
  await expect(conflict).toBeHidden();
  expect(await starts(page)).toEqual([]);

  await page.getByRole("button", { name: "Upload →" }).click();
  await conflict.getByRole("button", { name: "Skip existing" }).click();
  await expect(page.locator(".transfer-progress-text")).toHaveText("Copied 1 file, 1 skipped.");
  expect(await read(page, "remote", `${REMOTE}/notes.txt`)).toBe("remote notes");
  expect((await starts(page))[0].conflict).toBe("skip");

  await page.getByRole("button", { name: "Upload →" }).click();
  await conflict.getByRole("button", { name: "Overwrite" }).click();
  await expect(page.locator(".transfer-progress-text")).toHaveText("Copied 2 files.");
  expect(await read(page, "remote", `${REMOTE}/notes.txt`)).toBe("hello");
});

test("progress is shown while copying and Cancel stops the transfer", async ({ page }) => {
  await openPopup(page);
  await page.evaluate(() => window.__transferFixture.gate(true));
  await row(page, "local", "photos").click();
  await page.getByRole("button", { name: "Upload →" }).click();
  await expect(page.locator(".transfer-progress-text")).toHaveText("Uploading photos: 0 / 800 B · 0/2 files");
  // Step 1 creates the folder, step 2 copies cat.png.
  await page.evaluate(() => window.__transferFixture.step());
  await page.evaluate(() => window.__transferFixture.step());
  await expect(page.locator(".transfer-progress-text")).toHaveText(
    `Uploading photos: 300 B / 800 B · 1/2 files · ${REMOTE}/proj/photos/cat.png`,
  );
  await expect(page.locator(".transfer-progress-bar")).toHaveJSProperty("value", 0.375);
  await expect(page.getByRole("button", { name: "Upload →" })).toBeDisabled();

  await page.getByRole("button", { name: "Cancel transfer" }).click();
  await expect(page.locator(".transfer-progress-text")).toHaveText("Cancelled after 1 file.");
  await expect(page.getByRole("button", { name: "Cancel transfer" })).toBeHidden();
  expect(await page.evaluate(() => window.__transferFixture.cancels())).toHaveLength(1);
  expect(await read(page, "remote", `${REMOTE}/proj/photos/dog.png`)).toBeNull();
});

test("a failed transfer reports its error and the popup stays usable", async ({ page }) => {
  await openPopup(page);
  await page.evaluate(() => window.__transferFixture.failNext("sftp write failed: disk full"));
  await row(page, "local", "notes.txt").click();
  await page.getByRole("button", { name: "Upload →" }).click();
  await expect(page.locator(".transfer-progress")).toHaveAttribute("data-state", "error");
  await expect(page.locator(".transfer-progress-text")).toHaveText("Failed after 0 files: sftp write failed: disk full");
  await page.getByRole("button", { name: "Upload →" }).click();
  await expect(page.locator(".transfer-progress-text")).toHaveText("Copied 1 file.");
});

test("closing during a transfer asks, and stopping cancels it", async ({ page }) => {
  await openPopup(page);
  await page.evaluate(() => window.__transferFixture.gate(true));
  await row(page, "remote", "main.rs").click();
  await page.getByRole("button", { name: "← Download" }).click();
  await page.getByRole("button", { name: "Close file transfer" }).click();
  const confirm = page.getByRole("dialog", { name: "Stop the transfer?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Keep copying" }).click();
  await expect(page.getByRole("dialog", { name: /File transfer/ })).toBeVisible();
  expect(await page.evaluate(() => window.__transferFixture.cancels())).toEqual([]);

  await page.getByRole("button", { name: "Close file transfer" }).click();
  await page.getByRole("dialog", { name: "Stop the transfer?" }).getByRole("button", { name: "Stop and close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(() => window.__transferFixture.cancels())).toHaveLength(1);
  expect(await read(page, "local", `${LOCAL}/main.rs`)).toBeNull();
});

test("+ creates a folder in that pane and selects it", async ({ page }) => {
  await openPopup(page);
  await page.getByRole("button", { name: "Remote: new folder" }).click();
  const prompt = page.getByRole("dialog", { name: "New folder" });
  await prompt.getByRole("textbox").fill("새 폴더");
  await prompt.getByRole("button", { name: "Create" }).click();
  await expect(row(page, "remote", "새 폴더")).toHaveAttribute("aria-selected", "true");
  expect(await read(page, "remote", `${REMOTE}/proj/새 폴더`)).toBe("<dir>");
  await expect(page.getByRole("dialog", { name: /File transfer/ })).toBeVisible();
});

test("opening again for the same host keeps the one popup", async ({ page }) => {
  await openPopup(page);
  await page.evaluate(() => window.__transferFixture.open("~/proj"));
  await expect(page.locator("dialog.transfer-dialog")).toHaveCount(1);
});
