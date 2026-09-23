import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer } from "vite";

const require = createRequire(import.meta.url);
const { chromium } = require(process.argv[2] ?? "playwright");
const server = await createServer({ server: { host: "127.0.0.1", port: 1431, strictPort: true } });
await server.listen();
const browser = await chromium.launch({
  headless: true,
  ...(process.argv[3] ? { channel: process.argv[3] } : {}),
  args: ["--disable-gpu", "--no-proxy-server"],
});

try {
  const page = await browser.newPage({ viewport: { width: 412, height: 800 }, hasTouch: true });
  await page.goto("http://127.0.0.1:1431");
  await page.waitForSelector("#mobile-keys", { state: "attached" });
  await page.evaluate(async () => {
    const { mountMobileToolbar } = await import("/src/ui/mobileToolbar.ts");
    document.body.replaceChildren();
    const shell = document.createElement("main");
    shell.id = "shell";
    shell.className = "touch-terminal";
    document.body.append(shell);
    window.actions = [];
    window.testPane = {
      isComposing: false,
      mobileModifiers: { ctrl: false, alt: false },
      blocksMobileGesture() { return this.isComposing; },
      toggleMobileModifier(key) {
        this.mobileModifiers[key] = !this.mobileModifiers[key];
        window.actions.push(key);
      },
      sendMobileKey(key) { window.actions.push(key); },
    };
    mountMobileToolbar(shell, () => window.testPane);
  });
  const actions = () => page.evaluate(() => [...window.actions]);
  const ctrl = page.locator('[data-key="ctrl"]');
  await ctrl.tap();
  assert.deepEqual(await actions(), ["ctrl"], "a touch must activate once on release");
  await ctrl.evaluate((element) => element.dispatchEvent(new PointerEvent("click", {
    bubbles: true, pointerType: "touch", pointerId: 1, detail: 0,
  })));
  assert.deepEqual(await actions(), ["ctrl"], "Android detail=0 pointer click must not duplicate activation");
  await ctrl.focus();
  await page.keyboard.press("Enter");
  assert.deepEqual(await actions(), ["ctrl", "ctrl"], "keyboard activation must still work");

  const cdp = await page.context().newCDPSession(page);
  const box = await ctrl.boundingBox();
  assert.ok(box);
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
  assert.equal((await actions()).length, 2, "canceled touch must not activate");
  await ctrl.focus();
  await page.keyboard.press("Enter");
  assert.equal((await actions()).length, 3, "cancel must not suppress the next keyboard click");

  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 410, y: 790 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  assert.equal((await actions()).length, 3, "outside release must not activate");

  await page.evaluate(() => { window.testPane.isComposing = true; });
  await page.locator('[data-key="Escape"]').tap();
  assert.equal((await actions()).length, 3, "composition must block terminal injection");
  await page.evaluate(() => { window.testPane.isComposing = false; });
  await page.locator('[data-key="Tab"]').tap();
  await page.evaluate(() => window.actions.push("Beta"));
  assert.deepEqual((await actions()).slice(-2), ["Tab", "Beta"], "release must precede later typing");
  await page.locator('[data-key="b"]').tap();
  assert.equal((await actions()).at(-1), "b", "dedicated tmux prefix key must be available");
  console.log("PASS: pointer release, zero-detail touch click, keyboard activation, cancel, outside release, IME guard, ordering, B key");
} finally {
  await browser.close();
  await server.close();
}
