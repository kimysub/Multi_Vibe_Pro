// The CENTER pane toolbar (plan W9-2). A visible row of buttons that route
// through the SAME Workstation commands the Ctrl+Alt chords use — no duplicate
// tiling logic. Tooltips surface the matching chord so the buttons teach the
// keyboard shortcuts.

import type { WorkstationCommands } from "../workstation";

interface ToolbarButtonSpec {
  label: string;
  /** Tooltip text (the keyboard chord that does the same thing). */
  chord: string;
  run: (cmd: WorkstationCommands) => void;
}

const BUTTONS: ReadonlyArray<ToolbarButtonSpec> = [
  { label: "Split |", chord: "Ctrl+Alt+D", run: (c) => c.splitHorizontal() },
  { label: "Split —", chord: "Ctrl+Alt+S", run: (c) => c.splitVertical() },
  { label: "New pane", chord: "Ctrl+Alt+D", run: (c) => c.newPane() },
  { label: "Close pane", chord: "Ctrl+Alt+W", run: (c) => c.closePane() },
  { label: "Zoom", chord: "Ctrl+Alt+Z", run: (c) => c.zoom() },
];

/**
 * Build the toolbar into `container`. Each button calls the corresponding
 * Workstation command on click; the chords keep working independently.
 */
export function mountToolbar(container: HTMLElement, commands: WorkstationCommands): void {
  container.classList.add("pane-toolbar");
  container.replaceChildren();
  for (const spec of BUTTONS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "toolbar-button";
    button.textContent = spec.label;
    button.title = `${spec.label} (${spec.chord})`;
    button.addEventListener("click", () => spec.run(commands));
    container.appendChild(button);
  }
}
