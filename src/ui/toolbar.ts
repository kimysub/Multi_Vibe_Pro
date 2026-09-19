// The CENTER pane toolbar (plan W9-2). A visible row of buttons that route
// through the SAME Workstation commands the Ctrl+Alt chords use — no duplicate
// tiling logic. Tooltips surface the matching chord so the buttons teach the
// keyboard shortcuts.

import type { WorkstationCommands, WorkstationCommandState } from "../workstation";

interface ToolbarButtonSpec {
  label: string;
  chord?: string;
  run: (cmd: WorkstationCommands) => void;
}

export interface ToolbarOptions {
  onToggleSidebar: () => void;
  onToggleFiles: () => void;
}

export interface ToolbarControls {
  sidebarToggle: HTMLButtonElement;
  filesToggle: HTMLButtonElement;
  closePane: HTMLButtonElement;
  zoom: HTMLButtonElement;
  moreContent: HTMLElement;
  updateCommandState: (state: WorkstationCommandState) => void;
}

const BUTTONS: ReadonlyArray<ToolbarButtonSpec> = [
  { label: "Split |", chord: "Ctrl+Alt+D", run: (c) => c.splitHorizontal() },
  { label: "Split —", chord: "Ctrl+Alt+S", run: (c) => c.splitVertical() },
  { label: "New pane", run: (c) => c.newPane() },
  { label: "Close pane", chord: "Ctrl+Alt+W", run: (c) => c.closePane() },
  { label: "Zoom", chord: "Ctrl+Alt+Z", run: (c) => c.zoom() },
];

/**
 * Build the toolbar into `container`. Each button calls the corresponding
 * Workstation command on click; the chords keep working independently.
 */
export function mountToolbar(
  container: HTMLElement,
  commands: WorkstationCommands,
  options: ToolbarOptions,
): ToolbarControls {
  container.classList.add("pane-toolbar");
  container.replaceChildren();
  const sidebarToggle = document.createElement("button");
  sidebarToggle.type = "button";
  sidebarToggle.className = "toolbar-button toolbar-essential sidebar-toolbar-toggle";
  sidebarToggle.textContent = "Sidebar";
  sidebarToggle.setAttribute("aria-controls", "sidebar");
  sidebarToggle.addEventListener("click", options.onToggleSidebar);
  const filesToggle = document.createElement("button");
  filesToggle.type = "button";
  filesToggle.className = "toolbar-button toolbar-essential file-panel-toggle";
  filesToggle.textContent = "Files";
  filesToggle.setAttribute("aria-controls", "file-panel");
  filesToggle.addEventListener("click", options.onToggleFiles);
  container.append(sidebarToggle, filesToggle);

  let closePane: HTMLButtonElement | null = null;
  let zoom: HTMLButtonElement | null = null;
  for (const spec of BUTTONS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "toolbar-button";
    if (spec.label === "Close pane") {
      button.classList.add("toolbar-essential", "toolbar-close-pane");
      closePane = button;
    }
    if (spec.label === "Zoom") zoom = button;
    button.textContent = spec.label;
    button.title = spec.chord ? `${spec.label} (${spec.chord})` : spec.label;
    button.addEventListener("click", () => spec.run(commands));
    container.appendChild(button);
  }

  const more = document.createElement("details");
  more.className = "toolbar-more";
  const summary = document.createElement("summary");
  summary.className = "toolbar-button toolbar-essential";
  summary.textContent = "More";
  summary.setAttribute("aria-label", "More toolbar controls");
  const moreContent = document.createElement("div");
  moreContent.className = "toolbar-more-content";
  more.append(summary, moreContent);
  container.append(more);

  if (closePane === null || zoom === null) throw new Error("Toolbar command controls missing");
  const closeReason = document.createElement("span");
  closeReason.id = "toolbar-close-disabled-reason";
  closeReason.className = "visually-hidden";
  container.append(closeReason);
  closePane.setAttribute("aria-describedby", closeReason.id);
  const updateCommandState = (state: WorkstationCommandState): void => {
    closePane.disabled = !state.canClose;
    closeReason.textContent = state.disabledReason ?? "Close the focused pane";
    closePane.title = state.canClose
      ? "Close pane (Ctrl+Alt+W)"
      : (state.disabledReason ?? "Close pane unavailable");
    zoom.textContent = state.isZoomed ? "Restore" : "Zoom";
    zoom.title = `${zoom.textContent} (Ctrl+Alt+Z)`;
  };
  return { sidebarToggle, filesToggle, closePane, zoom, moreContent, updateCommandState };
}
