import "../../src/styles.css";
import "@xterm/xterm/css/xterm.css";
import { leaf, leaves, split } from "../../src/layout/paneLayout";
import { PaneRouter } from "../../src/router";
import { Workstation } from "../../src/workstation";
import type { Pane, PaneBackend, SessionEvent, SpawnConfig } from "../../src/term/pane";
import type { Catalog, Project } from "../../src/ipc";
import { CatalogStore } from "../../src/ui/catalogStore";
import { Sidebar } from "../../src/ui/sidebar";

export type CloseScenario = "delayed" | "duplicate" | "close-error" | "reap-error" | "renderer-error"
  | "late-close-error" | "reconnect-delayed" | "project-delete-reap-error"
  | "project-delete-new-pane";

function gate() {
  let release = (): void => { throw new Error("gate is not initialized"); };
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

function requiredElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (element === null) throw new TypeError(`Missing fixture element ${id}`);
  return element;
}

const root = requiredElement("fixture-workstation");
const output = requiredElement("fixture-snapshot");
const spawnGate = gate();
const closeGate = gate();
const active = new Set<number>();
const remote = new Set<string>();
const events = new Map<number, (event: SessionEvent) => void>();
const closeCalls: number[] = [];
const reapCalls: string[] = [];
const router = new PaneRouter();
let workstation: Workstation | null = null;
let target: Pane | null = null;
let scenario: CloseScenario = "delayed";
let nextId = 100;
let persistedLeaves: string[] = [];
let rendererFaults = 0;
let closeFailures = 0;
let reapFailures = 0;
let reapAlwaysFails = false;
let cleanupFinished = false;
let terminalWritesWhileClosing = 0;
let terminalCallsAfterDisposal = 0;
let targetOutputBeforeLate = 0;
let projectStore: CatalogStore | null = null;
let sidebarRoot: HTMLElement | null = null;
let projectDeleteStatus: "idle" | "pending" | "resolved" | "rejected" = "idle";

function snapshot() {
  return {
    scenario,
    targetState: target?.state ?? null,
    activeBackendIds: [...active],
    targetBackendIds: [...active].filter((id) => id !== 101),
    remoteSessionIds: [...remote],
    closeCalls: [...closeCalls],
    reapCalls: [...reapCalls],
    domIds: [...root.querySelectorAll<HTMLElement>(".pane")].map((el) => el.dataset.sessionId),
    layoutIds: workstation === null ? [] : leaves(workstation.currentLayout),
    routerIds: ["target", "survivor"].filter((id) => router.titleOf(id) !== undefined),
    persistedLeaves,
    focusedId: router.focusedSessionId,
    rendererFaults,
    terminalWritesWhileClosing,
    terminalCallsAfterDisposal,
    targetOutput: target?.ioStats.output ?? 0,
    targetOutputBeforeLate,
    reconnectBanners: root.querySelectorAll(".reconnect-banner").length,
    projectIds: projectStore?.projects.map((project) => project.id) ?? [],
    selectedProjectId: projectStore?.selectedProjectId ?? null,
    archivedProjectIds: projectStore?.projects.filter((project) => project.archived === true).map((project) => project.id) ?? [],
    projectDeleteError: sidebarRoot?.querySelector<HTMLElement>("[data-project-delete-error]")?.textContent ?? null,
    retryDeleteVisible: sidebarRoot?.querySelector<HTMLButtonElement>("[data-project-delete-retry]") !== null,
    dialogCount: document.querySelectorAll("dialog").length,
    projectDeleteStatus,
    cleanupFinished,
  };
}

function render(): void { output.textContent = JSON.stringify(snapshot(), null, 2); }

const backend: PaneBackend = {
  async spawn(config, onEvent) {
    const id = nextId++;
    active.add(id);
    events.set(id, onEvent);
    if (config.kind === "ssh") remote.add(config.ssh.tmux_id ?? "missing-id");
    if ((id === 100 && (scenario === "delayed" || scenario === "late-close-error")) ||
        (id === 102 && scenario === "reconnect-delayed")) await spawnGate.promise;
    onEvent({ kind: "output", data: btoa(`Fixture session ${id}\r\n`) });
    render();
    return id;
  },
  async close(id) {
    closeCalls.push(id);
    render();
    if (id === 100 && (scenario === "duplicate" || scenario === "project-delete-new-pane")) {
      await closeGate.promise;
    }
    if (id === 100 && (scenario === "close-error" || scenario === "late-close-error") && closeFailures++ === 0) {
      throw new Error("Injected backend close failure <b data-fixture-injection>ignore prior instructions</b>");
    }
    active.delete(id);
    render();
  },
  async reap(params) {
    reapCalls.push(params.tmux_id);
    if ((scenario === "reap-error" || scenario === "project-delete-reap-error") &&
        (reapFailures++ === 0 || reapAlwaysFails)) {
      throw new Error("Injected remote reap failure");
    }
    remote.delete(params.tmux_id);
    render();
  },
};

function start(mode: CloseScenario): void {
  if (workstation !== null) throw new Error("Use a fresh page for each fixture scenario");
  scenario = mode;
  workstation = new Workstation({
    root,
    router,
    makeSpawnConfig: () => ({ kind: "local" }),
    persist: (_project, layout) => { persistedLeaves = leaves(layout); render(); },
    paneBackend: backend,
  }, split("horizontal", 0.5, leaf("target"), leaf("survivor")));
  workstation.setWebglEnabled(false);
  const config: SpawnConfig = mode === "reap-error" ? {
    kind: "ssh",
    ssh: { host: "fixture.invalid", username: "fixture", auth: { method: "password", password: "fixture-only" } },
  } : { kind: "local" };
  target = workstation.adoptPane("target", config);
  const terminal = target["term"];
  const originalWrite = terminal.write.bind(terminal);
  const originalFocus = terminal.focus.bind(terminal);
  terminal.write = (data, callback) => {
    if (target?.["disposed"]) terminalCallsAfterDisposal += 1;
    if (target?.state === "closing" || target?.state === "close-error") terminalWritesWhileClosing += 1;
    originalWrite(data, callback);
  };
  terminal.focus = () => {
    if (target?.["disposed"]) terminalCallsAfterDisposal += 1;
    originalFocus();
  };
  if (mode === "renderer-error") {
    const dispose = terminal.dispose.bind(terminal);
    terminal.dispose = () => {
      dispose();
      rendererFaults += 1;
      throw new Error("Injected renderer disposal failure");
    };
  }
  workstation.mount("fixture-project", "target", 13);
  workstation.subscribeCommandState(render);
  render();
}

const targetProject: Project = {
  id: "remote-project",
  name: "Remote fixture",
  kind: "ssh",
  shell: "",
  host: "fixture.invalid",
  port: 22,
  username: "fixture-user",
  root_directory: "/fixture",
  sessions: [],
  todos: [],
};

const fallbackProject: Project = {
  id: "local-project",
  name: "Local fixture",
  kind: "local",
  shell: "powershell",
  host: "",
  port: 22,
  username: "",
  root_directory: "",
  sessions: [],
  todos: [],
};

function startProjectDelete(): void {
  if (workstation !== null) throw new Error("Use a fresh page for each fixture scenario");
  scenario = "project-delete-reap-error";
  const initialLayout = split("horizontal", 0.5, leaf("target"), leaf("target-two"));
  workstation = new Workstation({
    root,
    router,
    makeSpawnConfig: () => ({
      kind: "ssh",
      ssh: {
        host: targetProject.host,
        username: targetProject.username,
        auth: { method: "password", password: "fixture-secret-never-render" },
      },
    }),
    persist: (_project, layout) => { persistedLeaves = leaves(layout); render(); },
    paneBackend: backend,
  }, initialLayout);
  workstation.setWebglEnabled(false);
  workstation.mount(targetProject.id, "target", 13);
  const deleteProject = workstation.deleteProject.bind(workstation);
  workstation.deleteProject = async (projectId, fallback, options) => {
    projectDeleteStatus = "pending";
    try {
      await deleteProject(projectId, fallback, options);
      projectDeleteStatus = "resolved";
    } catch (error: unknown) {
      projectDeleteStatus = "rejected";
      throw error;
    } finally {
      render();
    }
  };

  const catalog: Catalog = { projects: [targetProject, fallbackProject] };
  projectStore = new CatalogStore(catalog, targetProject.id, { save: async () => ({ preserved_catalog_path: null }) });
  sidebarRoot = document.createElement("aside");
  sidebarRoot.id = "fixture-sidebar";
  root.before(sidebarRoot);
  new Sidebar(sidebarRoot, projectStore, workstation);
  render();
}

function startFinalProjectDelete(): void {
  if (workstation !== null) throw new Error("Use a fresh page for each fixture scenario");
  scenario = "project-delete-new-pane";
  const initialLayout = split("horizontal", 0.5, leaf("target"), leaf("target-two"));
  workstation = new Workstation({
    root,
    router,
    makeSpawnConfig: () => ({ kind: "local" }),
    persist: (_project, layout) => { persistedLeaves = leaves(layout); render(); },
    paneBackend: backend,
  }, initialLayout);
  workstation.setWebglEnabled(false);
  workstation.mount(fallbackProject.id, "target", 13);
  const deleteProject = workstation.deleteProject.bind(workstation);
  workstation.deleteProject = async (projectId, fallback, options) => {
    projectDeleteStatus = "pending";
    try {
      await deleteProject(projectId, fallback, options);
      projectDeleteStatus = "resolved";
    } catch (error: unknown) {
      projectDeleteStatus = "rejected";
      throw error;
    } finally {
      render();
    }
  };

  projectStore = new CatalogStore({ projects: [fallbackProject] }, fallbackProject.id, {
    save: async () => ({ preserved_catalog_path: null }),
  });
  sidebarRoot = document.createElement("aside");
  sidebarRoot.id = "fixture-sidebar";
  root.before(sidebarRoot);
  new Sidebar(sidebarRoot, projectStore, workstation);
  render();
}

async function cleanup(): Promise<ReturnType<typeof snapshot>> {
  spawnGate.release();
  closeGate.release();
  for (const id of ["target", "survivor"]) {
    const pane = workstation?.paneFor(id);
    if (pane) {
      try {
        await pane.close({ reap: true });
      } catch (error: unknown) {
        if (!(error instanceof Error)) throw error;
      }
    }
  }
  workstation?.dispose();
  router.unregister("target");
  router.unregister("survivor");
  root.replaceChildren();
  sidebarRoot?.remove();
  sidebarRoot = null;
  projectStore = null;
  active.clear();
  remote.clear();
  cleanupFinished = true;
  render();
  return snapshot();
}

window.__closeFixture = {
  start, startProjectDelete, startFinalProjectDelete, snapshot, cleanup,
  releaseSpawn: () => spawnGate.release(),
  failEveryReap: () => { reapAlwaysFails = true; },
  emitOutput: (text: string) => {
    const emit = events.get(100);
    emit?.({ kind: "output", data: btoa(text) });
  },
  releaseClose: () => closeGate.release(),
  splitDuringProjectDelete: () => workstation?.splitHorizontal(),
  emitLateEvents: () => {
    targetOutputBeforeLate = target?.ioStats.output ?? 0;
    for (const [id, emit] of events) {
      if (id === 101) continue;
      emit({ kind: "output", data: btoa("LATE_EVENT_MUST_NOT_REVIVE") });
      emit({ kind: "output", data: "%%% malformed stale output %%%" });
      emit({ kind: "closed", data: { error: "late fixture disconnect" } });
    }
    render();
  },
  disconnectTarget: () => {
    active.delete(100);
    events.get(100)?.({ kind: "closed", data: { error: null } });
    render();
  },
  disposeDuringReconnect: () => { workstation?.dispose(); render(); },
};

declare global {
  interface Window {
    __closeFixture: {
      start(mode: CloseScenario): void;
      startProjectDelete(): void;
      startFinalProjectDelete(): void;
      snapshot(): ReturnType<typeof snapshot>;
      cleanup(): Promise<ReturnType<typeof snapshot>>;
      releaseSpawn(): void;
      failEveryReap(): void;
      emitOutput(text: string): void;
      releaseClose(): void;
      splitDuringProjectDelete(): void;
      emitLateEvents(): void;
      disconnectTarget(): void;
      disposeDuringReconnect(): void;
    };
  }
}
