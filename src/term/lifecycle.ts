export type PaneLifecycleState =
  | "connecting"
  | "open"
  | "closing"
  | "close-error"
  | "exited";

type DelayHandle = ReturnType<typeof globalThis.setTimeout> | (() => void);

export interface PaneLifecycleDependencies {
  closeBackend: (id: number) => Promise<void>;
  reapBackend: () => Promise<void>;
  onStateChange?: (state: PaneLifecycleState) => void;
  onCloseDelayed?: () => void;
  scheduleDelay?: (callback: () => void) => DelayHandle;
  cancelDelay?: (handle: DelayHandle) => void;
}

export interface PaneCloseOptions {
  reap: boolean;
}

export class PaneLifecycle {
  private readonly dependencies: PaneLifecycleDependencies;
  private generation = 0;
  private currentState: PaneLifecycleState = "connecting";
  private currentBackendId: number | null = null;
  private readonly inFlight = new Map<number, Promise<void>>();
  private readonly pendingBackendCleanup = new Set<number>();
  private currentCloseRequest: Promise<void> | null = null;

  constructor(dependencies: PaneLifecycleDependencies) {
    this.dependencies = dependencies;
  }

  get state(): PaneLifecycleState {
    return this.currentState;
  }

  get backendId(): number | null {
    return this.currentBackendId;
  }

  get closeRequest(): Promise<void> | null {
    return this.currentCloseRequest;
  }

  connect(spawn: (generation: number) => Promise<number>): Promise<void> {
    if (this.currentState === "closing") return Promise.reject(new Error("pane is closing"));
    const generation = ++this.generation;
    this.setState("connecting");

    const spawnResult = Promise.resolve()
      .then(() => spawn(generation))
      .then(
        (id) => ({ kind: "spawned" as const, id }),
        (error: unknown) => ({ kind: "failed" as const, error }),
      );

    const work = spawnResult.then(async (result) => {
      if (result.kind === "failed") {
        if (this.generation === generation && this.currentState === "connecting") {
          this.setState("exited");
          throw result.error;
        }
        return;
      }

      if (this.generation === generation && this.currentState === "connecting") {
        this.currentBackendId = result.id;
        this.setState("open");
        return;
      }

      try {
        await this.dependencies.closeBackend(result.id);
      } catch (error) {
        this.pendingBackendCleanup.add(result.id);
        throw error;
      }
    });

    this.inFlight.set(generation, work);
    void work.finally(() => this.inFlight.delete(generation)).catch(() => {});
    return work;
  }

  acceptsEvents(generation: number = this.generation): boolean {
    return (
      generation === this.generation &&
      (this.currentState === "connecting" || this.currentState === "open")
    );
  }

  sessionExited(generation: number): boolean {
    if (!this.acceptsEvents(generation)) return false;
    this.currentBackendId = null;
    this.setState("exited");
    return true;
  }

  close(options: PaneCloseOptions): Promise<void> {
    if (this.currentCloseRequest !== null) return this.currentCloseRequest;
    if (this.currentState === "exited" && !options.reap) return Promise.resolve();

    ++this.generation;
    this.setState("closing");
    const delayed = () => {
      if (this.currentState === "closing") this.dependencies.onCloseDelayed?.();
    };
    let cancelDelay: () => void;
    if (this.dependencies.scheduleDelay) {
      const handle = this.dependencies.scheduleDelay(delayed);
      cancelDelay = () => this.dependencies.cancelDelay?.(handle);
    } else {
      const handle = globalThis.setTimeout(delayed, 5_000);
      cancelDelay = () => globalThis.clearTimeout(handle);
    }

    const operation = this.finishClose(options).then(
      () => {
        this.setState("exited");
      },
      (error: unknown) => {
        this.setState("close-error");
        throw error;
      },
    );
    const tracked = operation.finally(() => {
      cancelDelay();
      if (this.currentCloseRequest === tracked && this.currentState === "close-error") {
        this.currentCloseRequest = null;
      }
    });
    this.currentCloseRequest = tracked;
    return tracked;
  }

  private async finishClose(options: PaneCloseOptions): Promise<void> {
    await Promise.all([...this.inFlight.values()]);
    for (const id of this.pendingBackendCleanup) {
      await this.dependencies.closeBackend(id);
      this.pendingBackendCleanup.delete(id);
    }
    if (this.currentBackendId !== null) {
      const id = this.currentBackendId;
      await this.dependencies.closeBackend(id);
      this.currentBackendId = null;
    }
    if (options.reap) await this.dependencies.reapBackend();
  }

  private setState(state: PaneLifecycleState): void {
    if (this.currentState === state) return;
    this.currentState = state;
    this.dependencies.onStateChange?.(state);
  }
}
