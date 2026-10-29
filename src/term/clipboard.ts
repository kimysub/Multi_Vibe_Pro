import { countPasteLines, normalizePaste } from "./paste.ts";

export interface ClipboardIO {
  write(text: string): Promise<boolean>;
  /** Empty text is ""; unavailable/denied is null. */
  read(): Promise<string | null>;
}
export type ClipboardResult =
  | { kind: "copied" }
  | { kind: "pasted"; lines: number }
  | { kind: "no-selection" | "empty" | "unavailable" | "not-ready" | "cancelled" | "busy" };
export interface PasteTarget {
  /** Includes session, terminal, focus and composition lifetime checks. */
  isCurrent(): boolean;
  paste(text: string): void;
}

/** All explicit actions and native paste events have one owner per pane. */
export class TerminalClipboard {
  private pendingPaste = false;
  private readonly io: ClipboardIO;
  private readonly captureTarget: () => PasteTarget | null;
  constructor(io: ClipboardIO, captureTarget: () => PasteTarget | null) {
    this.io = io;
    this.captureTarget = captureTarget;
  }
  async copy(text: string): Promise<ClipboardResult> {
    if (!text) return { kind: "no-selection" };
    try {
      // Never cache writes: another application can replace the clipboard.
      return { kind: await this.io.write(text) ? "copied" : "unavailable" };
    } catch { return { kind: "unavailable" }; }
  }
  async paste(read: () => Promise<string | null> = () => this.io.read()): Promise<ClipboardResult> {
    if (this.pendingPaste) return { kind: "busy" };
    const target = this.captureTarget();
    if (!target || !target.isCurrent()) return { kind: "not-ready" };
    this.pendingPaste = true;
    try {
      const raw = await read();
      if (!target.isCurrent()) return { kind: "cancelled" };
      if (raw === null) return { kind: "unavailable" };
      const text = normalizePaste(raw);
      if (!text) return { kind: "empty" };
      // xterm owns bracketed-paste markers. Never append Enter or write raw PTY bytes.
      target.paste(text);
      return { kind: "pasted", lines: countPasteLines(text) };
    } catch { return { kind: "unavailable" }; }
    finally { this.pendingPaste = false; }
  }
}

export function clipboardMessage(result: ClipboardResult): string {
  switch (result.kind) {
    case "copied": return "Selection copied.";
    case "pasted": return `Pasted ${result.lines} ${result.lines === 1 ? "line" : "lines"}.`;
    case "no-selection": return "Select terminal text first. Use Shift+drag (Option+drag on Mac), or Copy to choose text.";
    case "empty": return "The clipboard contains no text.";
    case "unavailable": return "Clipboard access failed. Check clipboard permission, or use the system copy/paste menu.";
    case "not-ready": return "Paste needs an active, connected terminal. Finish composing text first.";
    case "cancelled": return "Paste cancelled because the terminal or focus changed. Try again in the active pane.";
    case "busy": return "A paste is already in progress.";
  }
}

/** Mouse reporting belongs to the CLI unless the user forces local selection. */
export function cliOwnsContextMenu(
  tracking: boolean,
  event: { shiftKey: boolean; altKey: boolean; pointerType?: string; button: number },
  isMac: boolean,
): boolean {
  if (event.pointerType === "touch" || event.button !== 2) return false;
  return tracking && !(isMac ? event.altKey : event.shiftKey);
}
