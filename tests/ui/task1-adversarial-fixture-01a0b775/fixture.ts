import "@xterm/xterm/css/xterm.css";
import { Pane, type PaneBackend, type SessionEvent } from "../../../src/term/pane";

type Deferred<T> = {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error: Error): void;
};

type QaResult = {
  iteration: number;
  phase: string;
  liveBackendIds: number[];
  closeCounts: Record<string, number>;
  postCloseWrites: number;
  revivedPanes: number;
  closeErrors: string[];
  retrySucceeded: boolean;
  disposeThrowCount: number;
  survivingControlClicks: number;
  delayedState: string;
  errorState: string;
  complete: boolean;
};

function deferred<T>(): Deferred<T> {
  let resolvePromise: ((value: T) => void) | undefined;
  let rejectPromise: ((error: Error) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  return {
    promise,
    resolve(value) {
      if (resolvePromise === undefined) throw new Error("deferred resolve unavailable");
      resolvePromise(value);
    },
    reject(error) {
      if (rejectPromise === undefined) throw new Error("deferred reject unavailable");
      rejectPromise(error);
    },
  };
}

const iteration = Number.parseInt(new URLSearchParams(window.location.search).get("iteration") ?? "0", 10);
const panes = document.querySelector<HTMLElement>("#panes");
const resultOutput = document.querySelector<HTMLOutputElement>("#result");
if (panes === null || resultOutput === null) throw new Error("fixture roots unavailable");

const qa: QaResult = {
  iteration,
  phase: "ready",
  liveBackendIds: [],
  closeCounts: {},
  postCloseWrites: 0,
  revivedPanes: 0,
  closeErrors: [],
  retrySucceeded: false,
  disposeThrowCount: 0,
  survivingControlClicks: 0,
  delayedState: "absent",
  errorState: "absent",
  complete: false,
};

const liveIds = new Set<number>();
const closeCounts = new Map<number, number>();
const delayedSpawn = deferred<number>();
const delayedClose = deferred<void>();
let delayedEvent: ((event: SessionEvent) => void) | null = null;
let delayedPane: Pane | null = null;
let delayedStart: Promise<void> | null = null;
let delayedCloseRequest: Promise<void> | null = null;
let errorPane: Pane | null = null;
let failNextErrorClose = true;

function publish(phase: string): void {
  qa.phase = phase;
  qa.liveBackendIds = [...liveIds].sort((left, right) => left - right);
  qa.closeCounts = Object.fromEntries(
    [...closeCounts.entries()].sort(([left], [right]) => left - right).map(([id, count]) => [String(id), count]),
  );
  qa.delayedState = delayedPane?.state ?? "absent";
  qa.errorState = errorPane?.state ?? "absent";
  qa.revivedPanes = document.querySelectorAll("[data-revived='true']").length;
  qa.complete =
    qa.liveBackendIds.length === 0 &&
    qa.closeCounts["701"] === 1 &&
    qa.closeCounts["702"] === 2 &&
    qa.postCloseWrites === 0 &&
    qa.revivedPanes === 0 &&
    qa.closeErrors.length === 1 &&
    qa.retrySucceeded &&
    qa.disposeThrowCount === 1 &&
    qa.survivingControlClicks === 1;
  resultOutput.value = JSON.stringify(qa);
  resultOutput.textContent = JSON.stringify(qa, null, 2);
}

function button(id: string, action: () => void | Promise<void>): void {
  const control = document.querySelector<HTMLButtonElement>(`#${id}`);
  if (control === null) throw new Error(`missing control ${id}`);
  control.addEventListener("click", () => {
    Promise.resolve(action()).catch((error: unknown) => {
      qa.closeErrors.push(error instanceof Error ? error.message : String(error));
      publish(`${id}-error`);
    });
  });
}

function paneContainer(id: string): HTMLElement {
  const container = document.createElement("div");
  container.className = "qa-pane";
  container.dataset.qaPane = id;
  container.style.width = "720px";
  container.style.height = "180px";
  container.style.border = "1px solid #64748b";
  container.style.margin = "12px 0";
  panes.appendChild(container);
  return container;
}

function trackWrites(pane: Pane): object {
  const terminal = Reflect.get(pane, "term");
  if (typeof terminal !== "object" || terminal === null) throw new Error("runtime terminal unavailable");
  const originalWrite = Reflect.get(terminal, "write");
  if (typeof originalWrite !== "function") throw new Error("runtime terminal write unavailable");
  Reflect.set(terminal, "write", (...args: unknown[]) => {
    if (pane.state === "closing" || pane.state === "close-error" || pane.state === "exited") {
      qa.postCloseWrites += 1;
    }
    return Reflect.apply(originalWrite, terminal, args);
  });
  return terminal;
}

function callbacks() {
  return {
    onRequestFocus: () => {},
    onStateChange: () => publish("state-change"),
  };
}

const delayedBackend: PaneBackend = {
  spawn: async (_config, onEvent) => {
    delayedEvent = onEvent;
    const id = await delayedSpawn.promise;
    liveIds.add(id);
    return id;
  },
  close: async (id) => {
    closeCounts.set(id, (closeCounts.get(id) ?? 0) + 1);
    await delayedClose.promise;
    liveIds.delete(id);
  },
  reap: async () => {},
};

const errorBackend: PaneBackend = {
  spawn: async (_config, onEvent) => {
    void onEvent;
    liveIds.add(702);
    return 702;
  },
  close: async (id) => {
    closeCounts.set(id, (closeCounts.get(id) ?? 0) + 1);
    if (failNextErrorClose) {
      failNextErrorClose = false;
      throw new Error("fixture close failure");
    }
    liveIds.delete(id);
  },
  reap: async () => {},
};

button("start-delayed", () => {
  if (delayedPane !== null) throw new Error("delayed pane already started");
  const container = paneContainer("delayed");
  delayedPane = new Pane("qa-delayed", container, { kind: "local" }, callbacks(), {
    webglEnabled: false,
    backend: delayedBackend,
  });
  trackWrites(delayedPane);
  delayedStart = delayedPane.start();
  publish("delayed-started");
});

button("close-before-resolve", () => {
  if (delayedPane === null) throw new Error("delayed pane missing");
  delayedCloseRequest = delayedPane.close({ reap: true }).then(() => {
    delayedPane?.container.remove();
    publish("delayed-closed");
  });
  publish("delayed-closing");
});

button("resolve-spawn", async () => {
  delayedSpawn.resolve(701);
  await Promise.resolve();
  publish("spawn-resolved");
});

button("emit-output", () => {
  delayedEvent?.({ kind: "output", data: btoa("POST_CLOSE_OUTPUT") });
  publish("output-emitted");
});

button("duplicate-close", () => {
  if (delayedPane === null) throw new Error("delayed pane missing");
  void delayedPane.close({ reap: true });
  publish("duplicate-close-requested");
});

button("inject-dispose", async () => {
  if (delayedPane === null || delayedCloseRequest === null) throw new Error("delayed close missing");
  const terminal = Reflect.get(delayedPane, "term");
  if (typeof terminal !== "object" || terminal === null) throw new Error("runtime terminal unavailable");
  Reflect.set(terminal, "dispose", () => {
    qa.disposeThrowCount += 1;
    throw new Error("injected renderer dispose failure");
  });
  delayedClose.resolve();
  await Promise.all([delayedStart, delayedCloseRequest]);
  delayedEvent?.({ kind: "output", data: btoa("POST_COMPLETION_OUTPUT") });
  publish("dispose-injected");
});

button("start-error", async () => {
  if (errorPane !== null) throw new Error("error pane already started");
  const container = paneContainer("error");
  errorPane = new Pane("qa-error", container, { kind: "local" }, callbacks(), {
    webglEnabled: false,
    backend: errorBackend,
  });
  trackWrites(errorPane);
  await errorPane.start();
  publish("error-started");
});

button("fail-close", async () => {
  if (errorPane === null) throw new Error("error pane missing");
  try {
    await errorPane.close({ reap: false });
    throw new Error("expected close failure was not observed");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message !== "fixture close failure") throw error;
    qa.closeErrors.push(message);
    publish("error-observed");
  }
});

button("retry-close", async () => {
  if (errorPane === null) throw new Error("error pane missing");
  await errorPane.close({ reap: false });
  errorPane.container.remove();
  qa.retrySucceeded = true;
  publish("retry-succeeded");
});

button("surviving-control", () => {
  qa.survivingControlClicks += 1;
  publish("survivor-clicked");
});

publish("ready");
