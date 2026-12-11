import { expect, test as base, type Page } from "@playwright/test";
import { isolatedCatalog, type TestCatalog } from "./catalog";

export interface InvokeRecord {
  readonly command: string;
  readonly id: number | null;
  readonly allowRecoveryOverwrite: boolean | null;
}

interface HarnessSnapshot {
  readonly catalog: TestCatalog;
  readonly invokes: readonly InvokeRecord[];
  readonly liveBackendIds: readonly number[];
}

interface UiHarnessOptions {
  readonly catalog?: TestCatalog;
  readonly delayFirstSpawn?: boolean;
  readonly loadRecovery?: {
    readonly reason: "corrupt" | "unreadable";
    readonly catalogPath: string;
  };
  /** Version the mocked updater reports as available; none when omitted. */
  readonly availableUpdate?: string;
}

export interface UiApp {
  readonly page: Page;
  open(options?: UiHarnessOptions): Promise<void>;
  snapshot(): Promise<HarnessSnapshot>;
  closeCalls(): Promise<readonly InvokeRecord[]>;
  queueCloseFailure(message: string): Promise<void>;
  queueCloseDelay(): Promise<void>;
  finishDelayedClose(): Promise<void>;
  finishDelayedSpawn(): Promise<void>;
  emitClosed(id: number): Promise<void>;
  queueSpawnDelay(): Promise<void>;
  queueSaveFailure(message: string): Promise<void>;
}

interface Fixtures {
  readonly uiApp: UiApp;
}

export const test = base.extend<Fixtures>({
  uiApp: async ({ page }, use) => {
    const app = createUiApp(page);
    await use(app);
  },
});

export { expect };

function createUiApp(page: Page): UiApp {
  return {
    page,
    async open(options = {}) {
      const catalog = options.catalog ?? isolatedCatalog();
      await page.addInitScript(installTauriHarness, {
        catalog,
        delayFirstSpawn: options.delayFirstSpawn ?? false,
        loadRecovery: options.loadRecovery ?? null,
        availableUpdate: options.availableUpdate ?? null,
      });
      await page.goto("/");
      await expect(page.locator("#shell")).toBeVisible();
      await expect(page.locator(".pane")).toHaveCount(1);
    },
    snapshot: () => page.evaluate(() => window.__uiHarness.snapshot()),
    async closeCalls() {
      const snapshot = await this.snapshot();
      return snapshot.invokes.filter((entry) => entry.command === "close");
    },
    queueCloseFailure: (message) => page.evaluate((value) => window.__uiHarness.queueCloseFailure(value), message),
    queueCloseDelay: () => page.evaluate(() => window.__uiHarness.queueCloseDelay()),
    finishDelayedClose: () => page.evaluate(() => window.__uiHarness.finishDelayedClose()),
    finishDelayedSpawn: () => page.evaluate(() => window.__uiHarness.finishDelayedSpawn()),
    emitClosed: (id) => page.evaluate(
      (backendId) => window.__uiHarness.emit(backendId, { kind: "closed", data: { error: null } }),
      id,
    ),
    queueSpawnDelay: () => page.evaluate(() => window.__uiHarness.queueSpawnDelay()),
    queueSaveFailure: (message) => page.evaluate((value) => window.__uiHarness.queueSaveFailure(value), message),
  };
}

function installTauriHarness(options: {
  readonly catalog: TestCatalog;
  readonly delayFirstSpawn: boolean;
  readonly loadRecovery: { readonly reason: "corrupt" | "unreadable"; readonly catalogPath: string } | null;
  readonly availableUpdate: string | null;
}): void {
  type Callback = (payload: { readonly index: number; readonly message: unknown }) => void;
  type Deferred = { readonly resolve: () => void };
  type SpawnDeferred = { readonly id: number; readonly resolve: (id: number) => void };
  const callbacks = new Map<number, Callback>();
  const channels = new Map<number, { readonly callbackId: number; nextIndex: number }>();
  const invokes: InvokeRecord[] = [];
  const liveBackendIds = new Set<number>();
  const closeFailures: string[] = [];
  const saveFailures: string[] = [];
  const delayedCloses: Deferred[] = [];
  const delayedSpawns: SpawnDeferred[] = [];
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null;
  const isTestCatalog = (value: unknown): value is TestCatalog =>
    isRecord(value) && Array.isArray(value.projects);
  const catalogKey = "mvp-ui-fixture-catalog";
  const storedCatalog = window.localStorage.getItem(catalogKey);
  const parsedCatalog: unknown = storedCatalog === null ? null : JSON.parse(storedCatalog);
  let catalog = isTestCatalog(parsedCatalog) ? parsedCatalog : structuredClone(options.catalog);
  let callbackId = 1;
  let backendId = 100;
  let delayNextClose = false;
  let lastClipboardText: string | null = null;
  let delayNextSpawn = options.delayFirstSpawn;
  const channelId = (value: unknown): number => {
    if (!isRecord(value) || typeof value.id !== "number") {
      throw new TypeError("spawn requires a Channel");
    }
    return value.id;
  };

  const invoke = async (command: string, args: Record<string, unknown> = {}): Promise<unknown> => {
    const id = typeof args.id === "number" ? args.id : null;
    const allowRecoveryOverwrite = typeof args.allowRecoveryOverwrite === "boolean"
      ? args.allowRecoveryOverwrite
      : null;
    invokes.push({ command, id, allowRecoveryOverwrite });
    if (command === "plugin:clipboard-manager|write_text" && typeof args.text === "string") {
      lastClipboardText = args.text;
    }
    if (command === "load_catalog") {
      if (options.loadRecovery !== null) {
        return {
          status: "recovery_required",
          reason: options.loadRecovery.reason,
          catalog_path: options.loadRecovery.catalogPath,
        };
      }
      return { status: "loaded", catalog: structuredClone(catalog) };
    }
    if (command === "save_catalog") {
      const failure = saveFailures.shift();
      if (failure !== undefined) throw new Error(failure);
      if (!isTestCatalog(args.catalog)) throw new TypeError("save_catalog requires a catalog");
      catalog = structuredClone(args.catalog);
      window.localStorage.setItem(catalogKey, JSON.stringify(catalog));
      return { preserved_catalog_path: null };
    }
    if (command === "spawn") {
      const idForSpawn = backendId;
      backendId += 1;
      channels.set(idForSpawn, { callbackId: channelId(args.onEvent), nextIndex: 0 });
      liveBackendIds.add(idForSpawn);
      if (delayNextSpawn) {
        delayNextSpawn = false;
        return new Promise<number>((resolve) => delayedSpawns.push({ id: idForSpawn, resolve }));
      }
      return idForSpawn;
    }
    if (command === "close") {
      if (id === null) throw new TypeError("close requires a numeric id");
      const failure = closeFailures.shift();
      if (failure !== undefined) throw new Error(failure);
      if (delayNextClose) {
        delayNextClose = false;
        await new Promise<void>((resolve) => delayedCloses.push({ resolve }));
      }
      liveBackendIds.delete(id);
      return null;
    }
    if (command === "plugin:updater|check" && options.availableUpdate !== null) {
      return { rid: 1, currentVersion: "0.0.0", version: options.availableUpdate, rawJson: {} };
    }
    if (command === "classify_local_root") {
      const path = String(args.path);
      if (path.startsWith("Z:")) return "network"; // mock mapped-drive API, not path inference
      if (path.startsWith("C:")) return "windows";
      if (path.startsWith("\\\\wsl.localhost\\")) return "wsl";
      if (path.startsWith("\\\\server\\")) return "network";
      return "unknown";
    }
    if (command === "fs_list_dir") return [];
    if (command === "fs_read_file") return "first\nsecond\nthird\n";
    if (command.startsWith("vcs_")) return "";
    return null;
  };

  window.__TAURI_INTERNALS__ = {
    invoke,
    transformCallback(callback: Callback) {
      const id = callbackId;
      callbackId += 1;
      callbacks.set(id, callback);
      return id;
    },
    unregisterCallback(id: number) {
      callbacks.delete(id);
    },
  };
  window.__uiHarness = {
    snapshot: () => ({
      catalog: structuredClone(catalog),
      invokes: structuredClone(invokes),
      liveBackendIds: [...liveBackendIds],
    }),
    clipboardText: () => lastClipboardText,
    queueCloseFailure(message: string) {
      closeFailures.push(message);
    },
    queueCloseDelay() {
      delayNextClose = true;
    },
    finishDelayedClose() {
      delayedCloses.shift()?.resolve();
    },
    finishDelayedSpawn() {
      const pending = delayedSpawns.shift();
      if (pending !== undefined) pending.resolve(pending.id);
    },
    queueSaveFailure(message: string) {
      saveFailures.push(message);
    },
    queueSpawnDelay() {
      delayNextSpawn = true;
    },
    emit(id: number, message: unknown) {
      const channel = channels.get(id);
      if (channel === undefined) throw new RangeError(`unknown backend id ${id}`);
      const callback = callbacks.get(channel.callbackId);
      if (callback === undefined) throw new RangeError(`missing callback ${channel.callbackId}`);
      callback({ index: channel.nextIndex, message });
      channel.nextIndex += 1;
      if (isRecord(message) && message.kind === "closed") liveBackendIds.delete(id);
    },
  };
}

declare global {
  interface Window {
    __TAURI_INTERNALS__: {
      readonly invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
      readonly transformCallback: (callback: (payload: { readonly index: number; readonly message: unknown }) => void) => number;
      readonly unregisterCallback: (id: number) => void;
    };
    __uiHarness: {
      readonly snapshot: () => HarnessSnapshot;
      /** The text the app last wrote to the clipboard, or null. */
      readonly clipboardText: () => string | null;
      readonly queueCloseFailure: (message: string) => void;
      readonly queueCloseDelay: () => void;
      readonly finishDelayedClose: () => void;
      readonly finishDelayedSpawn: () => void;
      readonly emit: (id: number, message: unknown) => void;
      readonly queueSaveFailure: (message: string) => void;
      readonly queueSpawnDelay: () => void;
    };
  }
}
