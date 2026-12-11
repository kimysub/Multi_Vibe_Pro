import { expect, test, type UiApp } from "./support/tauriHarness";

const b64 = (text: string): string =>
  Buffer.from(text, "utf8").toString("base64");

async function emitOutput(app: UiApp, backendId: number, text: string): Promise<void> {
  await app.page.evaluate(
    ({ id, data }) => window.__uiHarness.emit(id, { kind: "output", data }),
    { id: backendId, data: b64(text) },
  );
}

/** Click ⇅ and return the diagnostic dump the app copied. */
async function dump(app: UiApp): Promise<{ cursor: { x: number }; unicode: string }> {
  await app.page.getByRole("button", { name: "Focused pane I/O diagnostics" }).click();
  await expect(app.page.getByRole("button", { name: "Focused pane I/O diagnostics" }))
    .toContainText("diag copied");
  const text = await app.page.evaluate(() => window.__uiHarness.clipboardText());
  if (text === null) throw new Error("no diagnostic dump was copied");
  return JSON.parse(text);
}

// ConPTY, tmux and every agent CLI lay emoji out two cells wide. If the pane
// counts one, each redraw of a line holding an emoji lands a cell short and
// leaves the old text behind ("ink" on the screen).
for (const [name, glyph] of [["check mark", "✅"], ["cross", "❌"], ["rocket", "🚀"], ["sparkles", "✨"]] as const) {
  test(`an emoji (${name}) takes two cells, like the programs that print it assume`, async ({ uiApp }) => {
    await uiApp.open();
    await emitOutput(uiApp, 100, `\x1b[2J\x1b[H${glyph}`);
    const d = await dump(uiApp);
    expect(d.unicode).toBe("11");
    expect(d.cursor.x).toBe(2);
  });
}

test("Hangul stays two cells and box drawing stays one", async ({ uiApp }) => {
  await uiApp.open();
  await emitOutput(uiApp, 100, "\x1b[2J\x1b[H한─●");
  expect((await dump(uiApp)).cursor.x).toBe(4);
});
