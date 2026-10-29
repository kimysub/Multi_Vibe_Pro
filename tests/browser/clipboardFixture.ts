import "@xterm/xterm/css/xterm.css";
import "../../src/styles.css";
import { mockIPC } from "@tauri-apps/api/mocks";
import { leaf } from "../../src/layout/paneLayout";
import { PaneRouter } from "../../src/router";
import { Workstation } from "../../src/workstation";
import { mountToolbar } from "../../src/ui/toolbar";
import { mountMobileToolbar } from "../../src/ui/mobileToolbar";
import { installMobileViewport } from "../../src/ui/mobileViewport";
import { createShellController } from "../../src/ui/shellController";

// Never read or change the real clipboard, spawn a PTY, or connect to a server.
const state = {
  text: "paste fixture", reads: 0, copies: [] as string[],
  input: [] as { id: number; text: string }[], denied: false,
  deferRead: false, release: null as null | (() => void),
};
let nextId = 0;
mockIPC(async (command, args: any) => {
  if (command === "spawn") return ++nextId;
  if (command === "write") { state.input.push({ id: args.id, text: new TextDecoder().decode(new Uint8Array(args.data)) }); return; }
  if (command === "plugin:clipboard-manager|read_text") {
    state.reads++;
    if (state.denied) throw new Error("Synthetic permission denied");
    if (state.deferRead) await new Promise<void>(resolve => { state.release = resolve; });
    return state.text;
  }
  if (command === "plugin:clipboard-manager|write_text") {
    if (state.denied) throw new Error("Synthetic permission denied");
    state.text = args.text; state.copies.push(args.text); return;
  }
});
const router = new PaneRouter();
const workstation = new Workstation({
  root: document.getElementById("terminal")!, router,
  makeSpawnConfig: () => ({ kind: "local" }), persist: () => {},
}, leaf("fixture-pane"));
// Test-only setup uses the public adoption path; no saved projects are loaded.
(workstation as any).activeProjectId = "fixture";
(workstation as any).webglEnabled = false;
workstation.newPane();
const toolbar = mountToolbar(document.getElementById("toolbar")!, workstation, {
  onToggleSidebar: () => shell.toggleSidebar(toolbar.sidebarToggle),
  onToggleFiles: () => shell.toggleFiles(toolbar.filesToggle),
});
workstation.subscribeCommandState(toolbar.updateCommandState);
mountMobileToolbar(document.getElementById("center")!, () => workstation.paneFor(router.focusedSessionId));
installMobileViewport(document.getElementById("shell")!);
const backdrop = document.createElement("button");
backdrop.hidden = true;
document.getElementById("shell")!.append(backdrop);
const shell = createShellController({
  shell: document.getElementById("shell")!, sidebar: document.getElementById("sidebar")!,
  boundaryToggle: document.getElementById("sidebar-toggle") as HTMLButtonElement,
  sidebarResizer: document.getElementById("sidebar-resizer")!,
  filePanel: document.getElementById("file-panel")!, backdrop,
  toolbarSidebarToggle: toolbar.sidebarToggle, toolbarFilesToggle: toolbar.filesToggle,
  sidebarCollapsed: false, sidebarWidth: 280, filePanelVisible: false, filePanelWidth: 460,
  repaint: () => workstation.relayout(), persistSidebarCollapsed: () => {},
  persistSidebarWidth: () => {}, persistFilePanelVisible: () => {},
});
const pane = () => workstation.paneFor(router.focusedSessionId)!;
Object.assign(window, {
  fixture: {
    state, workstation, router, pane,
    term: () => (pane() as any).term,
    output: (text: string) => new Promise<void>(resolve => (pane() as any).term.write(text, resolve)),
    clear: () => { state.input.length = 0; state.copies.length = 0; state.reads = 0; },
  },
});
