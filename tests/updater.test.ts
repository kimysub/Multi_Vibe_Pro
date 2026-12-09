// Update scheduling + flow with fake updater deps (no Tauri, no DOM).
import test from "node:test";
import assert from "node:assert/strict";

import {
  LAST_CHECK_KEY,
  UpdateController,
  localDayKey,
  progressPercent,
  shouldAutoCheck,
  type UpdaterDeps,
} from "../src/ui/updater.ts";

function fakeEl() {
  return {
    hidden: true,
    textContent: "",
    disabled: false,
    title: "",
    classList: { toggle() {} },
    addEventListener() {},
  };
}

function deps(over: Partial<UpdaterDeps> = {}) {
  const store = new Map<string, string>();
  const d: UpdaterDeps & { checks: number; relaunches: number } = {
    checks: 0,
    relaunches: 0,
    check: async () => { d.checks++; return null; },
    relaunch: async () => { d.relaunches++; },
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, v); } },
    now: () => new Date(2026, 11, 10, 9, 0),
    available: () => true,
    ...over,
  };
  return d;
}

test("day key and auto-check gate", () => {
  assert.equal(localDayKey(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
  assert.equal(shouldAutoCheck(null, "2026-12-10"), true);
  assert.equal(shouldAutoCheck("2026-12-09", "2026-12-10"), true);
  assert.equal(shouldAutoCheck("2026-12-10", "2026-12-10"), false);
  assert.equal(progressPercent(50, 200), 25);
  assert.equal(progressPercent(10, undefined), null);
  assert.equal(progressPercent(300, 200), 100);
});

test("auto check runs once per day and records only successful checks", async () => {
  const d = deps();
  const c = new UpdateController(fakeEl() as never, fakeEl() as never, d);
  await c.autoCheck();
  await c.autoCheck();
  assert.equal(d.checks, 1);
  assert.equal(d.storage.getItem(LAST_CHECK_KEY), "2026-12-10");

  const failing = deps({ check: async () => { throw new Error("offline"); } });
  const c2 = new UpdateController(fakeEl() as never, fakeEl() as never, failing);
  await c2.autoCheck();
  assert.equal(failing.storage.getItem(LAST_CHECK_KEY), null);
});

test("a found update downloads, installs and relaunches with progress", async () => {
  const notice = fakeEl();
  const seen: string[] = [];
  const update = {
    version: "0.1.0-50",
    async downloadAndInstall(cb: (e: unknown) => void) {
      cb({ event: "Started", data: { contentLength: 100 } });
      cb({ event: "Progress", data: { chunkLength: 40 } });
      seen.push(notice.textContent);
      cb({ event: "Finished" });
      seen.push(notice.textContent);
    },
  };
  const d = deps({ check: async () => update as never });
  const c = new UpdateController(fakeEl() as never, notice as never, d);
  await c.run(true);
  assert.deepEqual(seen, ["Updating to 0.1.0-50… 40%", "Installing 0.1.0-50. The app will restart."]);
  assert.equal(d.relaunches, 1);
});

test("nothing runs outside the desktop app", async () => {
  const d = deps({ available: () => false });
  const c = new UpdateController(fakeEl() as never, fakeEl() as never, d);
  await c.autoCheck();
  await c.run(true);
  assert.equal(d.checks, 0);
});
