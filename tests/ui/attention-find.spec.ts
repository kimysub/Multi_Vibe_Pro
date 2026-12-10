import { expect, test, type UiApp } from "./support/tauriHarness";

const b64 = (text: string): string =>
  Buffer.from(text, "utf8").toString("base64");

async function emitOutput(app: UiApp, backendId: number, text: string): Promise<void> {
  await app.page.evaluate(
    ({ id, data }) => window.__uiHarness.emit(id, { kind: "output", data }),
    { id: backendId, data: b64(text) },
  );
}

async function splitTwo(app: UiApp): Promise<void> {
  await app.page.getByRole("button", { name: "Split |", exact: true }).click();
  await expect(app.page.locator(".pane")).toHaveCount(2);
}

test("a notification from a background pane marks it until it is looked at", async ({ uiApp }) => {
  await uiApp.open();
  await splitTwo(uiApp);
  const page = uiApp.page;
  const first = page.locator(".pane").nth(0);
  const second = page.locator(".pane").nth(1);
  // The split focuses the new pane, so the first one is in the background.
  await second.click();
  await expect(second).toHaveClass(/focused/);

  await emitOutput(uiApp, 100, "\x1b]9;Claude is waiting for your input\x07");
  await expect(first).toHaveClass(/needs-attention/);
  await expect(first).toHaveAttribute("data-attention", "Claude is waiting for your input");
  const status = page.locator(".status-attention");
  await expect(status).toBeVisible();
  await expect(status).toHaveText("● 1 waiting");
  await expect(page.locator(".project-row.selected .project-attention")).toHaveText("1");

  // A repeat signal does not stack.
  await emitOutput(uiApp, 100, "\x07");
  await expect(status).toHaveText("● 1 waiting");

  // Jumping to it (status bar click) focuses it and clears the mark.
  await status.click();
  await expect(first).toHaveClass(/focused/);
  await expect(first).not.toHaveClass(/needs-attention/);
  await expect(status).toBeHidden();
  await expect(page.locator(".project-row.selected .project-attention")).toBeHidden();
});

test("OSC 9 progress and other ConEmu sub-commands raise nothing", async ({ uiApp }) => {
  await uiApp.open();
  await splitTwo(uiApp);
  const first = uiApp.page.locator(".pane").nth(0);
  await uiApp.page.locator(".pane").nth(1).click();
  await emitOutput(uiApp, 100, "\x1b]9;4;1;50\x07\x1b]777;preexec\x07");
  await uiApp.page.waitForTimeout(100);
  await expect(first).not.toHaveClass(/needs-attention/);
});

test("Ctrl+Alt+J jumps to the oldest waiting pane", async ({ uiApp }) => {
  await uiApp.open();
  await splitTwo(uiApp);
  const page = uiApp.page;
  const first = page.locator(".pane").nth(0);
  await page.locator(".pane").nth(1).click();
  await emitOutput(uiApp, 100, "\x1b]777;notify;Codex;Approval needed\x07");
  await expect(first).toHaveAttribute("data-attention", "Codex: Approval needed");
  await page.keyboard.press("Control+Alt+j");
  await expect(first).toHaveClass(/focused/);
  await expect(first).not.toHaveClass(/needs-attention/);
});

test("find bar: smart case, counts, Enter steps, Esc closes", async ({ uiApp }) => {
  await uiApp.open();
  const page = uiApp.page;
  const pane = page.locator(".pane").first();
  await pane.click();
  await emitOutput(uiApp, 100, "hello world\r\nHELLO again\r\nsay hello\r\n");

  await page.keyboard.press("Control+Shift+F");
  const bar = pane.locator(".find-bar");
  await expect(bar).toBeVisible();
  const input = bar.getByRole("textbox", { name: "Find in terminal" });
  await expect(input).toBeFocused();

  await input.fill("hello");
  const count = bar.locator(".find-count");
  await expect(count).toHaveText(/^\d\/3$/);
  const before = Number((await count.textContent())?.split("/")[0]);
  await input.press("Enter");
  await expect(count).toHaveText(`${(before % 3) + 1}/3`);
  await input.press("Shift+Enter");
  await expect(count).toHaveText(`${before}/3`);
  await input.fill("HELLO");
  await expect(bar.locator(".find-count")).toHaveText("1/1");
  await input.fill("nothing-here");
  await expect(bar.locator(".find-count")).toHaveText("No results");

  await input.press("Escape");
  await expect(bar).toBeHidden();
});

test("Ctrl/Cmd+click on a printed path opens it in Files at that line", async ({ uiApp }) => {
  await uiApp.open();
  const page = uiApp.page;
  const pane = page.locator(".pane").first();
  await pane.click();
  // The shell reports its folder (OSC 7), then an agent prints a relative path.
  await emitOutput(uiApp, 100, "\x1b]7;file:///C:/work/app\x07src/a.ts:2 was edited\r\n");

  const screen = pane.locator(".xterm-screen");
  const box = await screen.boundingBox();
  if (box === null) throw new Error("terminal screen must be visible");
  // The path starts at row 1, column 1: a point just inside the top-left
  // corner of the screen is on its first cell whatever the cell size.
  const x = box.x + 3;
  const y = box.y + 3;
  // xterm writes output asynchronously and caches link results per ROW, so a
  // hover that raced the write keeps seeing an empty row until the pointer
  // leaves it: step off to a lower row and back until the link's hint shows.
  await expect(async () => {
    await page.mouse.move(x, y + 60);
    await page.mouse.move(x, y);
    await expect(pane).toHaveAttribute("title", /click to open in Files/, { timeout: 250 });
  }).toPass({ timeout: 5_000 });
  // A plain click (selecting, focusing) must not open anything.
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.locator("#file-panel .lg-main-label")).toHaveCount(0);
  await page.keyboard.down("Control");
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.up("Control");

  const label = page.locator("#file-panel .lg-main-label");
  await expect(label).toHaveText("C:\\work\\app\\src\\a.ts:2");
  await expect(page.locator("#file-panel .cm-target-line")).toHaveText("second");
});
