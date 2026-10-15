/** Status bar shown at the bottom of #shell (plan W9-sb). */

export interface StatusBarState {
  projectName?: string | null;
  connectionKind?: string | null;
  paneCount?: number;
  /** Focused pane's I/O counters, preformatted (null hides the segment). */
  io?: string | null;
}

export class StatusBar {
  private readonly root: HTMLElement;
  private readonly projectSeg: HTMLElement;
  private readonly kindSeg: HTMLElement;
  private readonly panesSeg: HTMLElement;
  private readonly ioSeg: HTMLButtonElement;

  constructor(el: HTMLElement) {
    this.root = el;

    this.projectSeg = document.createElement("span");
    this.projectSeg.className = "status-segment";

    this.kindSeg = document.createElement("span");
    this.kindSeg.className = "status-segment";

    this.panesSeg = document.createElement("span");
    this.panesSeg.className = "status-segment";

    this.ioSeg = document.createElement("button");
    this.ioSeg.type = "button";
    this.ioSeg.className = "status-segment status-io";
    this.ioSeg.setAttribute("aria-label", "Focused pane I/O diagnostics");
    this.ioSeg.style.padding = "0";
    this.ioSeg.style.border = "0";
    this.ioSeg.style.background = "none";
    this.ioSeg.style.color = "inherit";
    this.ioSeg.style.font = "inherit";
    this.ioSeg.title =
      "Focused pane I/O — typed→backend / backend→screen bytes, ⌖ cursor " +
      "(⚠ = failed writes). Click: force repaint + copy diagnostics.";

    this.root.append(this.projectSeg, this.kindSeg, this.panesSeg, this.ioSeg);
  }

  /** Wire the ⇅ segment's click (force repaint + diagnostic copy). */
  onIoClick(handler: () => void): void {
    this.ioSeg.addEventListener("click", handler);
  }

  update(state: StatusBarState): void {
    const { projectName, connectionKind, paneCount, io } = state;

    if (projectName !== undefined) {
      // Use textContent (not innerHTML) — project names are user-controlled.
      this.projectSeg.textContent = projectName ?? "";
      this.projectSeg.hidden = !projectName;
    }

    if (connectionKind !== undefined) {
      const label =
        connectionKind === "ssh"
          ? "SSH"
          : connectionKind === "local"
            ? "Local"
            : connectionKind ?? "";
      this.kindSeg.textContent = label;
      this.kindSeg.hidden = !label;
    }

    if (paneCount !== undefined) {
      this.panesSeg.textContent =
        paneCount === 1 ? "1 pane" : `${paneCount} panes`;
      this.panesSeg.hidden = paneCount === 0;
    }

    if (io !== undefined) {
      this.ioSeg.textContent = io ?? "";
      this.ioSeg.hidden = !io;
    }
  }
}
