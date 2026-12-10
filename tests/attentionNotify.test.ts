import test from "node:test";
import assert from "node:assert/strict";
import {
  AttentionNotifier,
  notificationText,
  notificationsEnabled,
  setNotificationsEnabled,
  shouldNotify,
  type NotifyPort,
} from "../src/ui/attentionNotify.ts";
import type { AttentionEntry } from "../src/term/attention.ts";

const entry = (over: Partial<AttentionEntry> = {}): AttentionEntry => ({
  sessionId: "s1",
  source: "osc9",
  message: "Claude is waiting for your input",
  at: 0,
  seq: 1,
  ...over,
});

function fakePort(granted: boolean, answer = "denied") {
  const sent: Array<[string, string]> = [];
  let asked = 0;
  const port: NotifyPort = {
    isPermissionGranted: async () => granted,
    requestPermission: async () => {
      asked += 1;
      return answer;
    },
    send: (title, body) => sent.push([title, body]),
  };
  return { port, sent, asked: () => asked };
}

test("notify only when enabled and the window is not in front", () => {
  assert.equal(shouldNotify({ enabled: true, windowFocused: false }), true);
  assert.equal(shouldNotify({ enabled: true, windowFocused: true }), false);
  assert.equal(shouldNotify({ enabled: false, windowFocused: false }), false);
});

test("text names the project and falls back for a bell", () => {
  assert.deepEqual(notificationText(entry(), "api"), {
    title: "Multi Vibe Pro — api",
    body: "Claude is waiting for your input",
  });
  assert.equal(notificationText(entry({ source: "bell", message: "" }), null).body, "Bell: a pane needs you");
  assert.equal(notificationText(entry(), null).title, "Multi Vibe Pro");
});

test("sends with permission, skips while the window is focused", async () => {
  const { port, sent } = fakePort(true);
  const n = new AttentionNotifier(port);
  assert.equal(await n.notify(entry(), "api", { enabled: true, windowFocused: true }), false);
  assert.equal(await n.notify(entry(), "api", { enabled: true, windowFocused: false }), true);
  assert.equal(sent.length, 1);
});

test("permission is asked once; a refusal sends nothing", async () => {
  const { port, sent, asked } = fakePort(false, "denied");
  const n = new AttentionNotifier(port);
  const ctx = { enabled: true, windowFocused: false };
  assert.equal(await n.notify(entry(), null, ctx), false);
  assert.equal(await n.notify(entry(), null, ctx), false);
  assert.equal(asked(), 1);
  assert.equal(sent.length, 0);
});

test("the on/off choice round-trips through storage and defaults on", () => {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  assert.equal(notificationsEnabled(storage), true);
  setNotificationsEnabled(false, storage);
  assert.equal(notificationsEnabled(storage), false);
  setNotificationsEnabled(true, storage);
  assert.equal(notificationsEnabled(storage), true);
});
