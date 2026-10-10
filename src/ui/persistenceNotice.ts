import type { Catalog } from "../ipc.ts";

export type PersistenceState =
  | { readonly status: "idle"; readonly lastSuccessfulSaveAt: number | null }
  | { readonly status: "saving"; readonly lastSuccessfulSaveAt: number | null }
  | {
      readonly status: "saved";
      readonly lastSuccessfulSaveAt: number;
      readonly preservedCatalogPath: string | null;
    }
  | {
      readonly status: "recovery_required";
      readonly lastSuccessfulSaveAt: null;
      readonly reason: "corrupt" | "unreadable";
      readonly catalogPath: string | null;
    }
  | {
      readonly status: "failed";
      readonly lastSuccessfulSaveAt: number | null;
      readonly message: string;
    };

export type CatalogPersistenceOptions = {
  readonly save: (
    catalog: Catalog,
    allowRecoveryOverwrite: boolean,
  ) => Promise<{ readonly preserved_catalog_path?: string | null } | void>;
  readonly now?: () => number;
  readonly recovery?: {
    readonly reason: "corrupt" | "unreadable";
    readonly catalogPath: string | null;
  };
};

type PersistenceListener = (state: PersistenceState) => void;

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message.length > 0
    ? error.message
    : "The catalog could not be saved.";
}

export class CatalogPersistence {
  private readonly save: CatalogPersistenceOptions["save"];
  private readonly now: () => number;
  private readonly listeners = new Set<PersistenceListener>();
  private readonly settleListeners = new Set<() => void>();
  private pendingSnapshot: Catalog | null = null;
  private active = false;
  private failed = false;
  private recoveryOverwriteRequired = false;
  private lastSuccessfulSaveAt: number | null = null;
  private preservedCatalogPath: string | null = null;
  private currentState: PersistenceState = {
    status: "idle",
    lastSuccessfulSaveAt: null,
  };

  constructor(options: CatalogPersistenceOptions) {
    this.save = options.save;
    this.now = options.now ?? Date.now;
    if (options.recovery !== undefined) {
      this.failed = true;
      this.recoveryOverwriteRequired = true;
      this.currentState = {
        status: "recovery_required",
        lastSuccessfulSaveAt: null,
        reason: options.recovery.reason,
        catalogPath: options.recovery.catalogPath,
      };
    }
  }

  get state(): PersistenceState {
    return this.currentState;
  }

  requestSave(catalog: Catalog): void {
    this.pendingSnapshot = catalog;
    if (this.failed || this.active) return;
    void this.drain();
  }

  retry(catalog: Catalog): void {
    if (!this.failed) return;
    this.failed = false;
    this.pendingSnapshot = catalog;
    void this.drain();
  }

  subscribe(listener: PersistenceListener): () => void {
    this.listeners.add(listener);
    listener(this.currentState);
    return () => this.listeners.delete(listener);
  }

  whenSettled(): Promise<void> {
    if (!this.active) return Promise.resolve();
    return new Promise((resolve) => this.settleListeners.add(resolve));
  }

  private async drain(): Promise<void> {
    if (this.active) return;
    this.active = true;
    this.update({ status: "saving", lastSuccessfulSaveAt: this.lastSuccessfulSaveAt });

    while (this.pendingSnapshot !== null) {
      const snapshot = this.pendingSnapshot;
      this.pendingSnapshot = null;
      try {
        const report = await this.save(snapshot, this.recoveryOverwriteRequired);
        this.preservedCatalogPath = report?.preserved_catalog_path ?? null;
        this.recoveryOverwriteRequired = false;
      } catch (error) {
        this.pendingSnapshot = snapshot;
        this.failed = true;
        this.active = false;
        this.update({
          status: "failed",
          lastSuccessfulSaveAt: this.lastSuccessfulSaveAt,
          message: errorMessage(error),
        });
        this.resolveSettled();
        return;
      }
    }

    this.active = false;
    this.lastSuccessfulSaveAt = this.now();
    this.update({
      status: "saved",
      lastSuccessfulSaveAt: this.lastSuccessfulSaveAt,
      preservedCatalogPath: this.preservedCatalogPath,
    });
    this.resolveSettled();
  }

  private update(state: PersistenceState): void {
    this.currentState = state;
    for (const listener of this.listeners) listener(state);
  }

  private resolveSettled(): void {
    for (const resolve of this.settleListeners) resolve();
    this.settleListeners.clear();
  }
}

export type PersistenceNoticeSource = {
  readonly persistenceState: PersistenceState;
  subscribePersistence(listener: PersistenceListener): () => void;
  retryPersistence(): void;
};

export function mountPersistenceNotice(
  host: HTMLElement,
  source: PersistenceNoticeSource,
): () => void {
  const notice = document.createElement("section");
  const message = document.createElement("span");
  const retry = document.createElement("button");
  notice.className = "persistence-notice";
  notice.setAttribute("role", "status");
  notice.setAttribute("aria-live", "polite");
  retry.type = "button";
  retry.addEventListener("click", () => source.retryPersistence());
  notice.append(message, retry);
  host.append(notice);

  const unsubscribe = source.subscribePersistence((state) => {
    notice.hidden = state.status === "idle";
    retry.hidden = state.status !== "failed" && state.status !== "recovery_required";
    switch (state.status) {
      case "idle":
        message.textContent = "";
        break;
      case "saving":
        message.textContent = "Saving workspace settings…";
        break;
      case "saved":
        message.textContent = state.preservedCatalogPath === null
          ? `Workspace settings saved at ${new Date(state.lastSuccessfulSaveAt).toLocaleTimeString()}.`
          : `Workspace settings saved. The original catalog was preserved at ${state.preservedCatalogPath}.`;
        break;
      case "failed":
        message.textContent = `Workspace settings were not saved. ${state.message}`;
        retry.textContent = "Retry save";
        break;
      case "recovery_required":
        message.textContent = state.catalogPath === null
          ? "The catalog could not be read. No catalog data has been changed."
          : `The catalog could not be read. The original at ${state.catalogPath} has not been changed.`;
        retry.textContent = "Preserve original and retry";
        break;
    }
  });

  return () => {
    unsubscribe();
    notice.remove();
  };
}
