import test from "node:test";
import assert from "node:assert/strict";
import { PaneLifecycle, type PaneLifecycleState } from "../src/term/lifecycle.ts";

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: Error) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

function lifecycleHarness(options: { closeFailure?: Error; reapFailure?: Error } = {}) {
  const calls: string[] = [];
  const states: PaneLifecycleState[] = [];
  const timers: Array<() => void> = [];
  const lifecycle = new PaneLifecycle({
    closeBackend: async (id) => {
      calls.push(`close:${id}`);
      if (options.closeFailure) throw options.closeFailure;
    },
    reapBackend: async () => {
      calls.push("reap");
      if (options.reapFailure) throw options.reapFailure;
    },
    onStateChange: (state) => states.push(state),
    onCloseDelayed: () => calls.push("delayed"),
    scheduleDelay: (callback) => {
      timers.push(callback);
      return callback;
    },
    cancelDelay: (handle) => {
      const index = timers.indexOf(handle);
      if (index >= 0) timers.splice(index, 1);
    },
  });
  return { lifecycle, calls, states, timers };
}

test("close during spawn reclaims the late backend id before SSH reap", async () => {
  const spawn = deferred<number>();
  const { lifecycle, calls } = lifecycleHarness();
  const connect = lifecycle.connect(() => spawn.promise);

  const close = lifecycle.close({ reap: true });
  assert.deepEqual(calls, [], "close waits while spawn is still in flight");
  spawn.resolve(41);

  await Promise.all([connect, close]);
  assert.deepEqual(calls, ["close:41", "reap"]);
  assert.equal(lifecycle.state, "exited");
  assert.equal(lifecycle.acceptsEvents(), false, "late output/closed events stay ignored");
});

test("a superseded spawn generation is reclaimed without replacing the current session", async () => {
  const first = deferred<number>();
  const second = deferred<number>();
  const { lifecycle, calls } = lifecycleHarness();

  const firstConnect = lifecycle.connect(() => first.promise);
  const secondConnect = lifecycle.connect(() => second.promise);
  second.resolve(22);
  await secondConnect;
  first.resolve(11);
  await firstConnect;

  assert.deepEqual(calls, ["close:11"]);
  assert.equal(lifecycle.backendId, 22);
  assert.equal(lifecycle.state, "open");
});

test("duplicate close requests share one operation and delayed status does not imply cancellation", async () => {
  const backendClose = deferred<void>();
  const calls: string[] = [];
  const timers: Array<() => void> = [];
  const lifecycle = new PaneLifecycle({
    closeBackend: async (id) => {
      calls.push(`close:${id}`);
      await backendClose.promise;
    },
    reapBackend: async () => calls.push("reap"),
    onStateChange: () => {},
    onCloseDelayed: () => calls.push("delayed"),
    scheduleDelay: (callback) => {
      timers.push(callback);
      return callback;
    },
    cancelDelay: () => {},
  });
  await lifecycle.connect(async () => 7);

  const firstClose = lifecycle.close({ reap: true });
  const secondClose = lifecycle.close({ reap: true });
  assert.equal(firstClose, secondClose);
  await Promise.resolve();
  assert.equal(calls.filter((entry) => entry === "close:7").length, 1);

  timers[0]?.();
  assert.equal(lifecycle.state, "closing");
  assert.equal(lifecycle.closeRequest, firstClose);
  assert.equal(calls.includes("delayed"), true);

  backendClose.resolve();
  await firstClose;
  assert.deepEqual(calls, ["close:7", "delayed", "reap"]);
});

test("a failed close remains retryable without overlapping the failed request", async () => {
  let attempt = 0;
  const calls: number[] = [];
  const lifecycle = new PaneLifecycle({
    closeBackend: async (id) => {
      calls.push(id);
      attempt += 1;
      if (attempt === 1) throw new Error("backend refused close");
    },
    reapBackend: async () => {},
    onStateChange: () => {},
    onCloseDelayed: () => {},
  });
  await lifecycle.connect(async () => 9);

  const failed = lifecycle.close({ reap: false });
  assert.equal(lifecycle.close({ reap: false }), failed);
  await assert.rejects(failed, /backend refused close/);
  assert.equal(lifecycle.state, "close-error");
  assert.equal(lifecycle.closeRequest, null);

  await lifecycle.close({ reap: false });
  assert.deepEqual(calls, [9, 9]);
  assert.equal(lifecycle.state, "exited");
});

test("a reap failure retries reap without closing the backend id twice", async () => {
  const calls: string[] = [];
  let reapAttempt = 0;
  const lifecycle = new PaneLifecycle({
    closeBackend: async (id) => calls.push(`close:${id}`),
    reapBackend: async () => {
      calls.push("reap");
      reapAttempt += 1;
      if (reapAttempt === 1) throw new Error("reap failed");
    },
  });
  await lifecycle.connect(async () => 12);

  await assert.rejects(lifecycle.close({ reap: true }), /reap failed/);
  assert.equal(lifecycle.state, "close-error");
  await lifecycle.close({ reap: true });

  assert.deepEqual(calls, ["close:12", "reap", "reap"]);
  assert.equal(lifecycle.state, "exited");
});

test("spawn rejection after close intent still permits reap and emits no late open state", async () => {
  const spawn = deferred<number>();
  const { lifecycle, calls, states } = lifecycleHarness();
  const connect = lifecycle.connect(() => spawn.promise);
  const close = lifecycle.close({ reap: true });
  spawn.reject(new Error("cancelled spawn"));

  await connect;
  await close;
  assert.deepEqual(calls, ["reap"]);
  assert.equal(states.slice(states.indexOf("closing") + 1).includes("open"), false);
});

test("failed cleanup of an old spawn preserves the current backend and every retry target", async () => {
  const oldSpawn = deferred<number>();
  const live = new Set<number>();
  let failed = false;
  const lifecycle = new PaneLifecycle({
    closeBackend: async (id) => {
      if (id === 11 && !failed) {
        failed = true;
        throw new Error("old spawn cleanup failed");
      }
      live.delete(id);
    },
    reapBackend: async () => {},
  });
  const first = lifecycle.connect(() => oldSpawn.promise);
  await lifecycle.connect(async () => {
    live.add(22);
    return 22;
  });
  live.add(11);
  oldSpawn.resolve(11);
  await assert.rejects(first, /old spawn cleanup failed/);

  assert.equal(lifecycle.backendId, 22, "a failed stale generation must not replace the active backend");
  await lifecycle.close({ reap: false });
  assert.deepEqual([...live], [], "successful close must release current and previously failed stale backends");
});
