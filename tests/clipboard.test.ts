import test from "node:test";
import assert from "node:assert/strict";
import { TerminalClipboard, cliOwnsContextMenu } from "../src/term/clipboard.ts";

function fixture() {
  const sent: string[] = [], written: string[] = [];
  let current = true, text: string | null = "a\r\nb\0", available = true, reads = 0;
  const clipboard = new TerminalClipboard({
    write: async value => { written.push(value); return available; },
    read: async () => { reads++; return text; },
  }, () => ({ isCurrent: () => current, paste: value => { sent.push(value); } }));
  return { clipboard, sent, written, get reads() { return reads; },
    current: (value: boolean) => { current = value; },
    text: (value: string | null) => { text = value; },
    available: (value: boolean) => { available = value; } };
}

test("explicit copy never writes an empty selection or caches another app's clipboard", async () => {
  const f = fixture();
  assert.equal((await f.clipboard.copy("")).kind, "no-selection");
  await f.clipboard.copy("same"); await f.clipboard.copy("same");
  assert.deepEqual(f.written, ["same", "same"]);
  f.available(false);
  assert.equal((await f.clipboard.copy("same")).kind, "unavailable");
});
test("paste is normalized once, without appending Enter or supplying bracket markers", async () => {
  const f = fixture();
  assert.deepEqual(await f.clipboard.paste(), { kind: "pasted", lines: 2 });
  assert.deepEqual(f.sent, ["a\nb"]);
});
test("empty text, denied access and disconnected terminals are distinct", async () => {
  const f = fixture();
  f.text(""); assert.equal((await f.clipboard.paste()).kind, "empty");
  f.text(null); assert.equal((await f.clipboard.paste()).kind, "unavailable");
  f.current(false); assert.equal((await f.clipboard.paste()).kind, "not-ready");
  assert.equal(f.reads, 2);
  assert.deepEqual(f.sent, []);
});
test("paste awaiting permission cannot reach a switched, closed or rebuilt terminal", async () => {
  const f = fixture();
  let resolve!: (s: string) => void;
  const paste = f.clipboard.paste(() => new Promise(r => { resolve = r; }));
  f.current(false); resolve("secret fixture");
  assert.equal((await paste).kind, "cancelled");
  assert.deepEqual(f.sent, []);
});
test("repeated actions/native events do not interleave an in-flight paste", async () => {
  const f = fixture();
  let resolve!: (s: string) => void;
  const first = f.clipboard.paste(() => new Promise(r => { resolve = r; }));
  assert.equal((await f.clipboard.paste()).kind, "busy");
  assert.equal(f.reads, 0);
  resolve("once"); await first;
  assert.deepEqual(f.sent, ["once"]);
  await f.clipboard.paste(async () => "next");
  assert.deepEqual(f.sent, ["once", "next"]);
});
test("exceptions release the paste latch and never claim success", async () => {
  const f = fixture();
  assert.equal((await f.clipboard.paste(async () => { throw new Error("denied"); })).kind, "unavailable");
  assert.equal((await f.clipboard.paste()).kind, "pasted");
});
test("CLI mouse ownership, local overrides, keyboard menu and touch are explicit", () => {
  const right = { button: 2, shiftKey: false, altKey: false };
  assert.equal(cliOwnsContextMenu(false, right, false), false);
  assert.equal(cliOwnsContextMenu(true, right, false), true);
  assert.equal(cliOwnsContextMenu(true, { ...right, shiftKey: true }, false), false);
  assert.equal(cliOwnsContextMenu(true, { ...right, altKey: true }, true), false);
  assert.equal(cliOwnsContextMenu(true, { ...right, button: 0 }, false), false);
  assert.equal(cliOwnsContextMenu(true, { ...right, pointerType: "touch" }, false), false);
});
