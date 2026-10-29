import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/tests/browser/clipboard.html");
  await page.waitForFunction(() => (window as any).fixture?.pane()?.state === "open");
  await page.evaluate(async () => {
    const f = (window as any).fixture;
    await f.output("Synthetic output: alpha beta\r\nSecond line\r\n");
    f.pane().focus(); f.clear();
  });
});

test("Ctrl+C/V belong to the CLI; explicit copy overwrites the clipboard each time", async ({ page }) => {
  await page.evaluate(() => (window as any).fixture.term().select(0, 0, 9));
  await page.keyboard.press("Control+c");
  expect(await page.evaluate(() => (window as any).fixture.state.input.map((e: any) => e.text))).toEqual(["\x03"]);
  expect(await page.evaluate(() => (window as any).fixture.state.copies)).toEqual([]);
  await page.keyboard.press("Control+v");
  expect(await page.evaluate(() => (window as any).fixture.state.input.at(-1).text)).toBe("\x16");
  await page.evaluate(() => (window as any).fixture.term().select(0, 0, 9));
  await page.keyboard.press("Control+Shift+c");
  await expect.poll(() => page.evaluate(() => (window as any).fixture.state.copies.length)).toBe(1);
  await page.evaluate(() => { (window as any).fixture.state.text = "other application"; });
  await page.getByRole("button", { name: "Copy", exact: true }).click();
  expect(await page.evaluate(() => (window as any).fixture.state.copies)).toEqual(["Synthetic", "Synthetic"]);
});

test("shortcut and native paste use xterm bracketed paste exactly once", async ({ page }) => {
  await page.evaluate(async () => {
    const f = (window as any).fixture;
    await f.output("\x1b[?2004h"); f.state.text = "one\r\ntwo\0";
    f.pane().toggleMobileModifier("ctrl"); f.clear();
  });
  await page.keyboard.press("Control+Shift+v");
  await expect.poll(() => page.evaluate(() => (window as any).fixture.state.input.length)).toBe(1);
  expect(await page.evaluate(() => (window as any).fixture.state.input[0].text)).toBe("\x1b[200~one\rtwo\x1b[201~");
  expect(await page.evaluate(() => (window as any).fixture.pane().mobileModifiers.ctrl)).toBe(false);
  await page.evaluate(() => {
    const transfer = new DataTransfer(); transfer.setData("text/plain", "native\r\npaste\0");
    (window as any).fixture.term().textarea.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: transfer }));
  });
  await expect.poll(() => page.evaluate(() => (window as any).fixture.state.input.length)).toBe(2);
  expect(await page.evaluate(() => (window as any).fixture.state.input[1].text)).toBe("\x1b[200~native\rpaste\x1b[201~");
  expect(await page.evaluate(() => (window as any).fixture.state.reads)).toBe(1);
});

test("permission/empty feedback is visible and failures never deliver input", async ({ page }) => {
  await page.evaluate(() => { (window as any).fixture.state.denied = true; });
  await page.getByRole("button", { name: "Paste", exact: true }).click();
  await expect(page.locator(".terminal-clipboard-status")).toContainText("access failed");
  await page.evaluate(() => { const s = (window as any).fixture.state; s.denied = false; s.text = ""; });
  await page.getByRole("button", { name: "Paste", exact: true }).click();
  await expect(page.locator(".terminal-clipboard-status")).toContainText("no text");
  expect(await page.evaluate(() => (window as any).fixture.state.input)).toEqual([]);
});

test("pending reads cancel after focus changes, including switching back", async ({ page }) => {
  await page.evaluate(() => {
    const f = (window as any).fixture;
    f.state.deferRead = true; void f.pane().pasteFromClipboard();
  });
  await page.waitForFunction(() => (window as any).fixture.state.release);
  await page.evaluate(() => {
    const f = (window as any).fixture, old = f.router.focusedSessionId;
    f.workstation.splitHorizontal(); f.router.focus(old); f.pane().focus();
    f.state.release();
  });
  await expect(page.locator(".terminal-clipboard-status")).toContainText("cancelled");
  expect(await page.evaluate(() => (window as any).fixture.state.input)).toEqual([]);
});

test("right click never auto-pastes and mouse-reporting mode retains CLI ownership", async ({ page }) => {
  const screen = page.locator(".xterm-screen").first();
  await screen.click({ button: "right", position: { x: 80, y: 40 } });
  await expect(page.getByRole("menu", { name: "Terminal clipboard" })).toBeVisible();
  expect(await page.evaluate(() => (window as any).fixture.state.reads)).toBe(0);
  await page.keyboard.press("Escape");
  await page.evaluate(async () => {
    const f = (window as any).fixture; await f.output("\x1b[?1049h\x1b[?1000h\x1b[?1006h"); f.clear();
  });
  await screen.click({ button: "right", position: { x: 80, y: 40 } });
  await expect(page.getByRole("menu")).toHaveCount(0);
  const reports = await page.evaluate(() => (window as any).fixture.state.input.map((e: any) => e.text));
  expect(reports.length).toBe(2);
  expect(reports.every((s: string) => s.startsWith("\x1b[<"))).toBe(true);
  await page.evaluate(() => (window as any).fixture.clear());
  const override = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform)) ? "Alt" : "Shift";
  await screen.click({ button: "right", modifiers: [override], position: { x: 80, y: 40 } });
  await expect(page.getByRole("menu")).toBeVisible();
  expect(await page.evaluate(() => (window as any).fixture.state.input)).toEqual([]);
});

test("dragging selects without modifying clipboard; Copy without a selection opens a snapshot", async ({ page }) => {
  const box = (await page.locator(".xterm-screen").first().boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + 8); await page.mouse.down();
  await page.mouse.move(box.x + 150, box.y + 8, { steps: 6 }); await page.mouse.up();
  expect(await page.evaluate(() => (window as any).fixture.term().hasSelection())).toBe(true);
  expect(await page.evaluate(() => (window as any).fixture.state.copies)).toEqual([]);
  await page.evaluate(() => (window as any).fixture.term().clearSelection());
  await page.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await page.evaluate(() => (window as any).fixture.state.copies)).toEqual([]);
  await page.getByRole("button", { name: "Select all", exact: true }).click();
  await page.getByRole("button", { name: "Copy selection", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("status")).toContainText("copied");
  expect(await page.evaluate(() => (window as any).fixture.state.input)).toEqual([]);
});

test("IME and key repeat do not start a second action", async ({ page }) => {
  await page.evaluate(() => {
    const f = (window as any).fixture, t = f.term().textarea;
    t.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "한" }));
    void f.pane().pasteFromClipboard();
  });
  await expect(page.locator(".terminal-clipboard-status")).toContainText("Finish composing");
  expect(await page.evaluate(() => (window as any).fixture.state.reads)).toBe(0);
  await page.evaluate(() => {
    const f = (window as any).fixture, t = f.term().textarea;
    t.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "" }));
    t.dispatchEvent(new KeyboardEvent("keydown", { key: "v", ctrlKey: true, shiftKey: true, repeat: true, bubbles: true, cancelable: true }));
  });
  expect(await page.evaluate(() => (window as any).fixture.state.reads)).toBe(0);
});

test("mobile toolbar buttons fit and snapshot text can be copied without CLI input", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.goto("/tests/browser/clipboard.html");
  await page.waitForFunction(() => (window as any).fixture?.pane()?.state === "open");
  await page.evaluate(async () => { await (window as any).fixture.output("Mobile synthetic output"); });
  const copy = page.getByRole("button", { name: "Copy", exact: true });
  const paste = page.getByRole("button", { name: "Paste", exact: true });
  await expect(copy).toBeVisible(); await expect(paste).toBeVisible();
  expect((await copy.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect((await page.locator("#center").boundingBox())!.width).toBeGreaterThanOrEqual(380);
  expect((await copy.boundingBox())!.y).toBe((await paste.boundingBox())!.y);
  expect((await paste.boundingBox())!.x + (await paste.boundingBox())!.width).toBeLessThanOrEqual(390);
  expect((await page.locator("#terminal").boundingBox())!.height).toBeGreaterThan(500);
  expect((await page.locator(".xterm-screen").boundingBox())!.width).toBeGreaterThan(370);
  const more = page.getByLabel("More toolbar controls");
  expect((await more.boundingBox())!.x + (await more.boundingBox())!.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: "validation/clipboard/mobile-toolbar.png" });
  await copy.tap();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByLabel("Terminal output snapshot").evaluate((node: HTMLTextAreaElement) => { node.setSelectionRange(0, 6); });
  await page.getByRole("button", { name: "Copy selection", exact: true }).tap();
  await expect.poll(() => page.evaluate(() => (window as any).fixture.state.copies.length)).toBe(1);
  expect(await page.evaluate(() => (window as any).fixture.state.copies[0])).toBe("Mobile");
  expect(await page.evaluate(() => (window as any).fixture.state.input)).toEqual([]);
  await page.screenshot({ path: "validation/clipboard/mobile-copy.png" });
  await page.getByRole("button", { name: "Close", exact: true }).tap();
  await page.evaluate(() => { (window as any).fixture.state.text = "mobile paste"; });
  await paste.tap();
  await expect.poll(() => page.evaluate(() => (window as any).fixture.state.input.map((e: any) => e.text))).toEqual(["mobile paste"]);
  await context.close();
});
