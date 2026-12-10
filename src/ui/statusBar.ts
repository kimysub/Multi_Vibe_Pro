/** Status bar shown at the bottom of #shell (plan W9-sb). */

export interface StatusBarState {
  projectName?: string | null;
  connectionKind?: string | null;
  paneCount?: number;
  /** Focused pane's I/O counters, preformatted (null hides the segment). */
  io?: string | null;
  /** Panes waiting for the person, and the oldest one's text (0 hides it). */
  attention?: { count: number; message: string };
}

export class StatusBar {
  private readonly root: HTMLElement;
  private readonly projectSeg: HTMLElement;
  private readonly kindSeg: HTMLElement;
  private readonly panesSeg: HTMLElement;
  private readonly ioSeg: HTMLButtonElement;
  private readonly attentionSeg: HTMLButtonElement;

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

    this.attentionSeg = document.createElement("button");
    this.attentionSeg.type = "button";
    this.attentionSeg.className = "status-segment status-attention";
    this.attentionSeg.hidden = true;

    this.root.append(this.projectSeg, this.kindSeg, this.panesSeg, this.attentionSeg, this.ioSeg);
  }

  /** Wire the "N waiting" segment's click (jump to the oldest waiting pane). */
  onAttentionClick(handler: () => void): void {
    this.attentionSeg.addEventListener("click", handler);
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

    if (state.attention !== undefined) {
      const { count, message } = state.attention;
      this.attentionSeg.hidden = count === 0;
      this.attentionSeg.textContent = count === 1 ? "● 1 waiting" : `● ${count} waiting`;
      const hint = message ? `Oldest: ${message}\n` : "";
      this.attentionSeg.title = `${hint}Click or Ctrl+Alt+J: jump to the pane that needs you`;
      this.attentionSeg.setAttribute("aria-label", `${count} pane${count === 1 ? "" : "s"} waiting for you`);
    }

    if (io !== undefined) {
      this.ioSeg.textContent = io ?? "";
      this.ioSeg.hidden = !io;
    }
  }
}
