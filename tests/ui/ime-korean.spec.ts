import { test, expect, type CDPSession, type Page } from "@playwright/test";

// Drives Chromium's REAL IME pipeline (CDP Input.imeSetComposition / insertText)
// against a real Pane, and asserts the bytes that reach the backend `write`.
// WebView2 is Chromium, so this exercises the same composition event order the
// Windows app sees. Chromium-only: WebKit has no CDP.
test.skip(({ browserName }) => browserName !== "chromium", "CDP IME input is Chromium-only");

type Step = { comp: string } | { commit: string } | { key: "Space" | "Enter" };

async function setup(page: Page): Promise<CDPSession> {
  await page.goto("/tests/browser/clipboard.html");
  await page.waitForFunction(() => (window as any).fixture?.pane()?.state === "open");
  await page.evaluate(() => { const f = (window as any).fixture; f.pane().focus(); f.clear(); });
  return page.context().newCDPSession(page);
}

async function press229(cdp: CDPSession, type: "rawKeyDown" | "keyUp"): Promise<void> {
  await cdp.send("Input.dispatchKeyEvent", { type, windowsVirtualKeyCode: 229, key: "Process", code: "KeyA" });
}

async function run(cdp: CDPSession, page: Page, steps: Step[], gapMs = 0): Promise<void> {
  for (const step of steps) {
    if ("key" in step) {
      const spec = step.key === "Space"
        ? { windowsVirtualKeyCode: 32, key: " ", code: "Space", text: " " }
        : { windowsVirtualKeyCode: 13, key: "Enter", code: "Enter", text: "\r" };
      await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...spec });
      await cdp.send("Input.dispatchKeyEvent", { type: "char", ...spec });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...spec });
    } else {
      await press229(cdp, "rawKeyDown");
      if ("commit" in step) await cdp.send("Input.insertText", { text: step.commit });
      else await cdp.send("Input.imeSetComposition", { text: step.comp, selectionStart: 1, selectionEnd: 1 });
      await press229(cdp, "keyUp");
    }
    if (gapMs) await page.waitForTimeout(gapMs);
  }
}

const sent = (page: Page): Promise<string> =>
  page.evaluate(() => (window as any).fixture.state.input.map((e: { text: string }) => e.text).join(""));

/** 안녕하세요 typed jamo by jamo, each syllable committed as the next one starts. */
const ANNYEONG: Step[] = [
  { comp: "ㅇ" }, { comp: "아" }, { comp: "안" }, { commit: "안" },
  { comp: "ㄴ" }, { comp: "녀" }, { comp: "녕" }, { commit: "녕" },
  { comp: "ㅎ" }, { comp: "하" }, { commit: "하" },
  { comp: "ㅅ" }, { comp: "세" }, { commit: "세" },
  { comp: "ㅇ" }, { comp: "요" }, { commit: "요" }, { key: "Space" },
];

test("back-to-back syllables reach the PTY complete and in order", async ({ page }) => {
  const cdp = await setup(page);
  for (let i = 0; i < 6; i++) await run(cdp, page, ANNYEONG);
  await expect.poll(() => sent(page)).toBe("안녕하세요 ".repeat(6));
  await page.waitForTimeout(100);
  expect(await sent(page)).toBe("안녕하세요 ".repeat(6));
});

test("a busy main thread (batched input) does not drop committed syllables", async ({ page }) => {
  const cdp = await setup(page);
  // Simulate heavy terminal output: the main thread is blocked most of the time,
  // so several IME events are delivered between timer turns.
  await page.evaluate(() => {
    (window as any).__busy = setInterval(() => { const t = performance.now(); while (performance.now() - t < 40) { /* busy */ } }, 45);
  });
  for (let i = 0; i < 4; i++) await run(cdp, page, ANNYEONG);
  await page.evaluate(() => clearInterval((window as any).__busy));
  await expect.poll(() => sent(page)).toBe("안녕하세요 ".repeat(4));
});

test("IME-mode space (keyCode 229, non-composition insertText) is sent once, after the syllable", async ({ page }) => {
  const cdp = await setup(page);
  await run(cdp, page, [{ comp: "ㅎ" }, { comp: "하" }, { comp: "한" }, { commit: "한" }]);
  await press229(cdp, "rawKeyDown");
  await cdp.send("Input.insertText", { text: " " });
  await press229(cdp, "keyUp");
  await run(cdp, page, [{ comp: "ㄱ" }, { comp: "그" }, { comp: "글" }, { commit: "글" }]);
  await expect.poll(() => sent(page)).toBe("한 글");
  await page.waitForTimeout(100);
  expect(await sent(page)).toBe("한 글");
});

test("one 229 keystroke that commits a syllable AND inserts a space delivers both", async ({ page }) => {
  // Windows: Space while composing is ONE 229 keydown → commit → plain insertText " " → keyup.
  const cdp = await setup(page);
  await run(cdp, page, [{ comp: "ㅎ" }, { comp: "하" }, { comp: "한" }]);
  await press229(cdp, "rawKeyDown");
  await cdp.send("Input.insertText", { text: "한" });
  await cdp.send("Input.insertText", { text: " " });
  await press229(cdp, "keyUp");
  await run(cdp, page, [{ comp: "ㄱ" }, { comp: "그" }, { comp: "글" }, { commit: "글" }]);
  await expect.poll(() => sent(page)).toBe("한 글");
  await page.waitForTimeout(100);
  expect(await sent(page)).toBe("한 글");
});

test("keydown-less insertText after a 229 keystroke is sent once (xterm's own path)", async ({ page }) => {
  const cdp = await setup(page);
  await press229(cdp, "rawKeyDown");
  await press229(cdp, "keyUp");
  await cdp.send("Input.insertText", { text: "😀" });
  await expect.poll(() => sent(page)).toBe("😀");
  await page.waitForTimeout(100);
  expect(await sent(page)).toBe("😀");
});

test("Enter while the last syllable is still composing sends it before CR, once", async ({ page }) => {
  const cdp = await setup(page);
  await run(cdp, page, [{ comp: "ㅇ" }, { comp: "아" }, { comp: "안" }, { commit: "안" }, { comp: "ㄴ" }, { comp: "녀" }, { comp: "녕" }, { key: "Enter" }]);
  await expect.poll(() => sent(page)).toBe("안녕\r");
  await page.waitForTimeout(100);
  expect(await sent(page)).toBe("안녕\r");
});

test("a final consonant that moves to the next syllable is committed correctly", async ({ page }) => {
  const cdp = await setup(page);
  // 각 + ㅏ → 가 committed, 가 composing (the IME commits different text than the last preview).
  await run(cdp, page, [{ comp: "ㄱ" }, { comp: "가" }, { comp: "각" }, { commit: "가" }, { comp: "가" }, { commit: "가" }]);
  await expect.poll(() => sent(page)).toBe("가가");
});

test("backspace inside a composition edits the syllable, not the PTY", async ({ page }) => {
  const cdp = await setup(page);
  await run(cdp, page, [{ comp: "ㅎ" }, { comp: "하" }, { comp: "한" }, { comp: "하" }, { commit: "하" }]);
  await expect.poll(() => sent(page)).toBe("하");
  await page.waitForTimeout(100);
  expect(await sent(page)).toBe("하");
});
