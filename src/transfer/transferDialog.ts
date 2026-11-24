// The file-transfer popup: the local machine on the left, the SSH host of the
// focused pane on the right. Files selected in one pane are copied into the
// folder shown in the other pane — with Ctrl+C / Ctrl+V (⌘C / ⌘V), the
// Upload → / ← Download buttons, or by dragging rows across. Folders copy
// recursively. The work happens in the backend (`remote::sftp_transfer`); this
// component only browses, asks about name conflicts, and shows progress.
//
// The decisions (selection, paste direction, conflicts, formatting) live in the
// pure `transferModel.ts`; the backend is injected so the Playwright fixture can
// drive every path without an SSH server.

import "../ui/dialog.css";
import "./transfer.css";
import { confirmDialog, promptDialog } from "../ui/dialog";
import { parentPath } from "../filepanel/target";
import {
  transferCancel,
  transferList,
  transferMkdir,
  transferStart,
  type TransferConflict,
  type TransferDirection,
  type TransferEvent,
  type TransferListing,
  type TransferSide,
  type TransferStartRequest,
  type TransferStatus,
} from "../ipc";
import type { SshSpawnParams } from "../term/pane";
import {
  clickSelect,
  conflictingNames,
  directionFrom,
  emptySelection,
  finishedSummary,
  formatBytes,
  isPosixPath,
  pasteDirection,
  progressFraction,
  pruneSelection,
  selectAll,
  selectedInOrder,
  sidesOf,
  sourcePaths,
  type Entry,
  type SelectionState,
  type Side,
} from "./transferModel";

export interface TransferBackend {
  list(side: TransferSide): Promise<TransferListing>;
  mkdir(side: TransferSide, name: string): Promise<string>;
  start(request: TransferStartRequest, onEvent: (event: TransferEvent) => void): Promise<TransferStatus>;
  cancel(transferId: string): Promise<void>;
}

export const ipcTransferBackend: TransferBackend = {
  list: transferList,
  mkdir: transferMkdir,
  start: transferStart,
  cancel: transferCancel,
};

export interface TransferDialogOptions {
  ssh: SshSpawnParams;
  /** Remote folder to open first (the project's working dir); "" = home. */
  remoteStart: string;
  backend?: TransferBackend;
}

const DRAG_MIME = "application/x-mvp-transfer";

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label: string, className = "app-dialog-button"): HTMLButtonElement {
  const b = el("button", className, label);
  b.type = "button";
  return b;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The Ctrl/⌘ modifier of the current platform. */
function primaryModifier(event: KeyboardEvent | MouseEvent): boolean {
  return event.ctrlKey || event.metaKey;
}

/** One folder view (left = local, right = remote). */
class FolderPane {
  readonly root: HTMLElement;
  readonly list: HTMLUListElement;
  private readonly pathInput: HTMLInputElement;
  private readonly upButton: HTMLButtonElement;
  private readonly status: HTMLElement;
  path = "";
  entries: Entry[] = [];
  selection: SelectionState = emptySelection();
  private cursor: string | null = null;
  private loadSeq = 0;
  private loading = false;
  private error: string | null = null;

  constructor(
    readonly side: Side,
    label: string,
    private readonly host: TransferDialog,
  ) {
    this.root = el("section", "transfer-pane");
    this.root.dataset.side = side;
    this.root.setAttribute("aria-label", label);

    const head = el("div", "transfer-pane-head");
    head.append(el("span", "transfer-pane-label", label));
    this.pathInput = el("input", "transfer-path");
    this.pathInput.type = "text";
    this.pathInput.spellcheck = false;
    this.pathInput.setAttribute("aria-label", `${label} path`);
    this.pathInput.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      void this.load(this.pathInput.value);
    });
    this.upButton = button("↑", "transfer-icon-button");
    this.upButton.title = "Parent folder (Backspace)";
    this.upButton.setAttribute("aria-label", `${label}: parent folder`);
    this.upButton.addEventListener("click", () => void this.goUp());
    const refresh = button("⟳", "transfer-icon-button");
    refresh.title = "Refresh";
    refresh.setAttribute("aria-label", `${label}: refresh`);
    refresh.addEventListener("click", () => void this.reload());
    const mkdir = button("+", "transfer-icon-button");
    mkdir.title = "New folder";
    mkdir.setAttribute("aria-label", `${label}: new folder`);
    mkdir.addEventListener("click", () => void this.newFolder());
    head.append(this.pathInput, this.upButton, refresh, mkdir);

    this.list = el("ul", "transfer-list");
    this.list.tabIndex = 0;
    this.list.setAttribute("role", "listbox");
    this.list.setAttribute("aria-multiselectable", "true");
    this.list.setAttribute("aria-label", `${label} files`);
    this.list.addEventListener("click", (event) => this.onClick(event));
    this.list.addEventListener("dblclick", (event) => this.onDoubleClick(event));
    this.list.addEventListener("keydown", (event) => this.onKeyDown(event));
    this.list.addEventListener("dragstart", (event) => this.onDragStart(event));
    this.list.addEventListener("dragend", () => host.endDrag());
    this.list.addEventListener("dragover", (event) => this.onDragOver(event));
    this.list.addEventListener("dragleave", () => this.root.classList.remove("drop-target"));
    this.list.addEventListener("drop", (event) => this.onDrop(event));

    this.status = el("p", "transfer-pane-status");
    this.status.setAttribute("aria-live", "polite");
    this.root.append(head, this.list, this.status);
  }

  get posix(): boolean {
    return this.side === "remote" || isPosixPath(this.path);
  }

  get order(): string[] {
    return this.entries.map((e) => e.name);
  }

  selectedNames(): string[] {
    return selectedInOrder(this.selection, this.order);
  }

  spec(path = this.path): TransferSide {
    return this.side === "local"
      ? { kind: "local", path }
      : { kind: "ssh", ssh: this.host.ssh, path };
  }

  /** Lists `path`; on failure keeps the previous listing and shows the error. */
  async load(path: string, select?: string): Promise<boolean> {
    const seq = ++this.loadSeq;
    this.loading = true;
    this.error = null;
    this.renderStatus();
    try {
      const listing = await this.host.backend.list(this.spec(path));
      if (seq !== this.loadSeq) return false;
      const changedDir = listing.path !== this.path;
      this.path = listing.path;
      this.entries = listing.entries;
      this.selection = changedDir ? emptySelection() : pruneSelection(this.selection, this.order);
      if (select !== undefined && this.order.includes(select)) {
        this.selection = clickSelect(emptySelection(), this.order, select, { toggle: false, shift: false });
      }
      this.cursor = changedDir ? (this.order[0] ?? null) : this.cursor;
      if (select !== undefined) this.cursor = select;
      return true;
    } catch (error) {
      if (seq !== this.loadSeq) return false;
      this.error = message(error);
      return false;
    } finally {
      if (seq === this.loadSeq) {
        this.loading = false;
        this.render();
      }
    }
  }

  reload(): Promise<boolean> {
    return this.load(this.path);
  }

  private async goUp(): Promise<void> {
    const parent = parentPath(this.path, this.posix);
    if (parent !== null) await this.load(parent);
  }

  private async enter(name: string): Promise<void> {
    const entry = this.entries.find((e) => e.name === name);
    if (!entry?.is_dir) return;
    const [child] = sourcePaths(this.path, [name], this.posix);
    await this.load(child);
  }

  private async newFolder(): Promise<void> {
    const name = await promptDialog({
      title: "New folder",
      message: `Create a folder in ${this.path}`,
      inputLabel: "Folder name",
      confirmLabel: "Create",
    });
    if (name === null || name.trim() === "") return;
    try {
      await this.host.backend.mkdir(this.spec(), name);
      await this.load(this.path, name.trim());
    } catch (error) {
      this.error = message(error);
      this.renderStatus();
    }
    this.list.focus();
  }

  focus(): void {
    this.list.focus();
  }

  /** Rebuilds the rows (after a listing). Selection changes use
   *  `renderSelection`, which keeps the row elements: replacing them between
   *  the two clicks of a double click, or under a drag, would lose the gesture. */
  render(): void {
    this.pathInput.value = this.path;
    this.upButton.disabled = parentPath(this.path, this.posix) === null;
    const rows = this.entries.map((entry) => {
      const row = el("li", `transfer-row ${entry.is_dir ? "is-dir" : "is-file"}`);
      row.setAttribute("role", "option");
      row.id = `transfer-${this.side}-${encodeURIComponent(entry.name)}`;
      row.dataset.name = entry.name;
      row.draggable = true;
      row.append(
        el("span", "transfer-row-name", entry.is_dir ? `${entry.name}/` : entry.name),
        el("span", "transfer-row-size", entry.is_dir || entry.size === null ? "" : formatBytes(entry.size)),
      );
      return row;
    });
    if (rows.length === 0 && !this.loading && this.error === null) {
      const empty = el("li", "transfer-empty", "Empty folder");
      empty.setAttribute("role", "presentation");
      rows.push(empty);
    }
    this.list.replaceChildren(...rows);
    this.renderSelection();
  }

  renderSelection(): void {
    for (const row of this.list.querySelectorAll<HTMLElement>(".transfer-row")) {
      const name = row.dataset.name ?? "";
      row.setAttribute("aria-selected", String(this.selection.selected.has(name)));
      row.classList.toggle("is-cursor", name === this.cursor);
    }
    const cursorRow = this.cursor === null ? null : this.rowFor(this.cursor);
    if (cursorRow) {
      this.list.setAttribute("aria-activedescendant", cursorRow.id);
      cursorRow.scrollIntoView?.({ block: "nearest" });
    } else {
      this.list.removeAttribute("aria-activedescendant");
    }
    this.renderStatus();
    this.host.syncActions();
  }

  private renderStatus(): void {
    this.status.classList.toggle("is-error", this.error !== null);
    if (this.error !== null) {
      this.status.textContent = this.error;
    } else if (this.loading) {
      this.status.textContent = "Loading…";
    } else {
      const count = this.entries.length;
      const selected = this.selection.selected.size;
      this.status.textContent = `${count} item${count === 1 ? "" : "s"}${selected > 0 ? ` · ${selected} selected` : ""}`;
    }
  }

  private rowFor(name: string): HTMLElement | null {
    return this.list.querySelector<HTMLElement>(`[data-name="${CSS.escape(name)}"]`);
  }

  private rowName(event: Event): string | null {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>(".transfer-row") : null;
    return target?.dataset.name ?? null;
  }

  private onClick(event: MouseEvent): void {
    const name = this.rowName(event);
    if (name === null) {
      if (!primaryModifier(event) && !event.shiftKey) this.selection = emptySelection();
      this.renderSelection();
      return;
    }
    this.selection = clickSelect(this.selection, this.order, name, {
      toggle: primaryModifier(event),
      shift: event.shiftKey,
    });
    this.cursor = name;
    this.renderSelection();
  }

  private onDoubleClick(event: MouseEvent): void {
    const name = this.rowName(event);
    if (name !== null) void this.enter(name);
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (event.isComposing || event.keyCode === 229) return;
    const order = this.order;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (order.length === 0) return;
      const at = this.cursor === null ? -1 : order.indexOf(this.cursor);
      const next =
        event.key === "ArrowDown" ? Math.min(order.length - 1, at + 1) : Math.max(0, at === -1 ? 0 : at - 1);
      this.cursor = order[next];
      this.selection = clickSelect(this.selection, order, this.cursor, { toggle: false, shift: event.shiftKey });
      this.renderSelection();
      return;
    }
    if (event.key === "Enter" && this.cursor !== null) {
      event.preventDefault();
      void this.enter(this.cursor);
      return;
    }
    if (event.key === "Backspace") {
      event.preventDefault();
      void this.goUp();
      return;
    }
    if (primaryModifier(event) && event.key.toLowerCase() === "a") {
      event.preventDefault();
      this.selection = selectAll(order);
      this.renderSelection();
    }
  }

  private onDragStart(event: DragEvent): void {
    const name = this.rowName(event);
    if (name === null || !event.dataTransfer) return;
    if (!this.selection.selected.has(name)) {
      this.selection = clickSelect(emptySelection(), this.order, name, { toggle: false, shift: false });
      this.cursor = name;
      this.renderSelection();
    }
    event.dataTransfer.setData(DRAG_MIME, this.side);
    event.dataTransfer.effectAllowed = "copy";
    this.host.beginDrag(this.side, this.path, this.selectedNames());
  }

  private onDragOver(event: DragEvent): void {
    if (!this.host.canDropOn(this.side)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    this.root.classList.add("drop-target");
  }

  private onDrop(event: DragEvent): void {
    this.root.classList.remove("drop-target");
    if (!this.host.canDropOn(this.side)) return;
    event.preventDefault();
    this.host.dropOn(this.side);
  }
}

/** What Ctrl+C / a drag picked up: the names and the folder they live in. */
interface Picked {
  side: Side;
  dir: string;
  names: string[];
}

let openDialog: TransferDialog | null = null;

export class TransferDialog {
  readonly backend: TransferBackend;
  readonly ssh: SshSpawnParams;
  private readonly dialog: HTMLDialogElement;
  private readonly panes: Record<Side, FolderPane>;
  private readonly uploadButton: HTMLButtonElement;
  private readonly downloadButton: HTMLButtonElement;
  private readonly notice: HTMLElement;
  private readonly conflictBar: HTMLElement;
  private readonly progressBox: HTMLElement;
  private readonly progressBar: HTMLProgressElement;
  private readonly progressText: HTMLElement;
  private readonly progressCancel: HTMLButtonElement;
  private readonly previousFocus: HTMLElement | null;
  private activeSide: Side = "local";
  private clipboard: Picked | null = null;
  private drag: Picked | null = null;
  private running: { id: string } | null = null;
  private closed = false;
  private resolveConflict: ((choice: TransferConflict | null) => void) | null = null;

  constructor(options: TransferDialogOptions) {
    this.backend = options.backend ?? ipcTransferBackend;
    this.ssh = options.ssh;
    this.previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const hostLabel = `${options.ssh.username}@${options.ssh.host}`;
    this.dialog = el("dialog", "app-dialog transfer-dialog");
    this.dialog.dataset.appDialog = "true";
    this.dialog.setAttribute("aria-modal", "true");
    this.dialog.setAttribute("aria-label", `File transfer with ${hostLabel}`);

    const header = el("header", "transfer-header");
    header.append(el("h2", "app-dialog-title", `File transfer · ${hostLabel}`));
    const close = button("✕", "transfer-icon-button transfer-close");
    close.setAttribute("aria-label", "Close file transfer");
    close.addEventListener("click", () => void this.requestClose());
    header.append(close);

    this.panes = {
      local: new FolderPane("local", "Local", this),
      remote: new FolderPane("remote", "Remote", this),
    };
    this.uploadButton = button("Upload →");
    this.uploadButton.title = "Copy the selected local files into the remote folder";
    this.uploadButton.addEventListener("click", () => void this.copySelection("local"));
    this.downloadButton = button("← Download");
    this.downloadButton.title = "Copy the selected remote files into the local folder";
    this.downloadButton.addEventListener("click", () => void this.copySelection("remote"));
    const middle = el("div", "transfer-actions");
    middle.append(this.uploadButton, this.downloadButton);
    const body = el("div", "transfer-body");
    body.append(this.panes.local.root, middle, this.panes.remote.root);

    this.conflictBar = el("div", "transfer-conflict");
    this.conflictBar.hidden = true;
    this.conflictBar.setAttribute("role", "alert");

    this.progressBox = el("div", "transfer-progress");
    this.progressBox.hidden = true;
    this.progressBar = el("progress", "transfer-progress-bar");
    this.progressBar.max = 1;
    this.progressText = el("p", "transfer-progress-text");
    this.progressText.setAttribute("aria-live", "polite");
    this.progressCancel = button("Cancel transfer");
    this.progressCancel.addEventListener("click", () => void this.cancelRunning());
    this.progressBox.append(this.progressBar, this.progressText, this.progressCancel);

    this.notice = el("p", "transfer-notice");
    this.notice.setAttribute("aria-live", "polite");
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
    const mod = isMac ? "⌘" : "Ctrl+";
    this.notice.textContent =
      `Select files, then ${mod}C and ${mod}V in the other pane, use the buttons, or drag them across.`;

    this.dialog.append(header, body, this.conflictBar, this.progressBox, this.notice);
    this.dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      if (this.resolveConflict) this.settleConflict(null);
      else void this.requestClose();
    });
    this.dialog.addEventListener("keydown", (event) => this.onKeyDown(event));
    this.dialog.addEventListener("focusin", (event) => this.trackActive(event));
    this.dialog.addEventListener("pointerdown", (event) => this.trackActive(event));
    document.body.append(this.dialog);
    this.dialog.showModal();
    this.panes.local.focus();

    void this.panes.local.load("");
    void this.openRemote(options.remoteStart);
  }

  get isOpen(): boolean {
    return !this.closed;
  }

  private async openRemote(start: string): Promise<void> {
    const ok = await this.panes.remote.load(start);
    // A project dir that does not exist on this host still opens the browser.
    if (!ok && start.trim() !== "" && !this.closed) await this.panes.remote.load("");
  }

  focus(): void {
    this.panes[this.activeSide].focus();
  }

  private trackActive(event: Event): void {
    const pane = event.target instanceof Element ? event.target.closest<HTMLElement>(".transfer-pane") : null;
    const side = pane?.dataset.side;
    if (side === "local" || side === "remote") this.activeSide = side;
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (event.isComposing || event.keyCode === 229) return;
    const inInput = event.target instanceof HTMLInputElement;
    if (!primaryModifier(event) || event.altKey || event.shiftKey || inInput) return;
    const key = event.key.toLowerCase();
    if (key === "c") {
      event.preventDefault();
      this.copyToClipboard();
    } else if (key === "v") {
      event.preventDefault();
      void this.paste();
    }
  }

  private copyToClipboard(): void {
    const pane = this.panes[this.activeSide];
    const names = pane.selectedNames();
    if (names.length === 0) {
      this.say("Select files first.");
      return;
    }
    this.clipboard = { side: pane.side, dir: pane.path, names };
    const where = pane.side === "local" ? "Remote" : "Local";
    this.say(`Copied ${names.length} item${names.length === 1 ? "" : "s"} — paste in the ${where} pane.`);
  }

  private async paste(): Promise<void> {
    const direction = pasteDirection(this.clipboard?.side ?? null, this.activeSide);
    if (this.clipboard === null) {
      this.say("Nothing copied yet.");
      return;
    }
    if (direction === null) {
      this.say("Paste in the other pane: copies go between the two machines.");
      return;
    }
    await this.transfer(direction, this.clipboard.dir, this.clipboard.names);
  }

  private async copySelection(from: Side): Promise<void> {
    const pane = this.panes[from];
    const names = pane.selectedNames();
    if (names.length === 0) return;
    await this.transfer(directionFrom(from), pane.path, names);
  }

  beginDrag(side: Side, dir: string, names: string[]): void {
    this.drag = { side, dir, names };
  }

  endDrag(): void {
    this.drag = null;
    for (const pane of Object.values(this.panes)) pane.root.classList.remove("drop-target");
  }

  canDropOn(side: Side): boolean {
    return this.drag !== null && this.drag.side !== side && this.drag.names.length > 0;
  }

  dropOn(side: Side): void {
    const drag = this.drag;
    this.endDrag();
    if (drag === null || drag.side === side) return;
    this.activeSide = side;
    void this.transfer(directionFrom(drag.side), drag.dir, drag.names);
  }

  syncActions(): void {
    const busy = this.running !== null || this.resolveConflict !== null;
    this.uploadButton.disabled = busy || this.panes.local.selection.selected.size === 0;
    this.downloadButton.disabled = busy || this.panes.remote.selection.selected.size === 0;
  }

  private say(text: string): void {
    this.notice.textContent = text;
  }

  private askConflict(names: string[], destDir: string): Promise<TransferConflict | null> {
    const shown = names.slice(0, 3).join(", ") + (names.length > 3 ? `, +${names.length - 3} more` : "");
    const text = el(
      "p",
      "transfer-conflict-text",
      `${names.length} item${names.length === 1 ? "" : "s"} already exist${names.length === 1 ? "s" : ""} in ${destDir}: ${shown}`,
    );
    const overwrite = button("Overwrite", "app-dialog-button app-dialog-button-danger");
    const skip = button("Skip existing");
    const cancel = button("Cancel");
    overwrite.addEventListener("click", () => this.settleConflict("overwrite"));
    skip.addEventListener("click", () => this.settleConflict("skip"));
    cancel.addEventListener("click", () => this.settleConflict(null));
    const actions = el("div", "app-dialog-actions");
    actions.append(cancel, skip, overwrite);
    this.conflictBar.replaceChildren(text, actions);
    this.conflictBar.hidden = false;
    const result = new Promise<TransferConflict | null>((resolve) => {
      this.resolveConflict = resolve;
    });
    this.syncActions();
    skip.focus();
    return result;
  }

  private settleConflict(choice: TransferConflict | null): void {
    const resolve = this.resolveConflict;
    this.resolveConflict = null;
    this.conflictBar.hidden = true;
    this.conflictBar.replaceChildren();
    this.syncActions();
    resolve?.(choice);
  }

  private async transfer(direction: TransferDirection, sourceDir: string, names: string[]): Promise<void> {
    if (this.running !== null) {
      this.say("A transfer is already running.");
      return;
    }
    if (this.resolveConflict !== null) return;
    const { source, dest } = sidesOf(direction);
    const sourcePane = this.panes[source];
    const destPane = this.panes[dest];
    const destDir = destPane.path;
    const conflicts = conflictingNames(names, destPane.entries, dest === "local");
    let conflict: TransferConflict = "overwrite";
    if (conflicts.length > 0) {
      const choice = await this.askConflict(conflicts, destDir);
      if (choice === null || this.closed) {
        this.say("Transfer cancelled.");
        destPane.focus();
        return;
      }
      conflict = choice;
    }

    const id = crypto.randomUUID();
    this.running = { id };
    this.syncActions();
    const verb = direction === "upload" ? "Uploading" : "Downloading";
    const what = names.length === 1 ? names[0] : `${names.length} items`;
    this.progressBox.hidden = false;
    this.progressBox.dataset.state = "running";
    this.progressBar.removeAttribute("value");
    this.progressCancel.hidden = false;
    this.progressCancel.disabled = false;
    this.progressText.textContent = `${verb} ${what} to ${destDir}…`;
    let total = { bytes: 0, files: 0 };
    let finished: Extract<TransferEvent, { kind: "finished" }> | null = null;

    const onEvent = (event: TransferEvent): void => {
      if (event.kind === "started") {
        total = { bytes: event.total_bytes, files: event.total_files };
        this.progressBar.value = progressFraction(0, total.bytes);
        this.progressText.textContent = `${verb} ${what}: 0 / ${formatBytes(total.bytes)} · 0/${total.files} files`;
      } else if (event.kind === "progress") {
        this.progressBar.value = progressFraction(event.bytes_done, total.bytes);
        this.progressText.textContent =
          `${verb} ${what}: ${formatBytes(event.bytes_done)} / ${formatBytes(total.bytes)} · ` +
          `${event.files_done}/${total.files} files · ${event.current}`;
      } else {
        finished = event;
      }
    };

    let status: TransferStatus;
    try {
      status = await this.backend.start(
        {
          transferId: id,
          ssh: this.ssh,
          direction,
          sources: sourcePaths(sourceDir, names, sourcePane.side === "remote" || isPosixPath(sourceDir)),
          destDir,
          conflict,
        },
        onEvent,
      );
    } catch (error) {
      status = "error";
      finished ??= { kind: "finished", status, bytes_done: 0, files_done: 0, skipped: 0, error: message(error) };
    }
    this.running = null;
    if (this.closed) return;
    const end = finished ?? { kind: "finished" as const, status, bytes_done: 0, files_done: 0, skipped: 0, error: null };
    this.progressBox.dataset.state = end.status;
    this.progressCancel.hidden = true;
    if (end.status === "done") this.progressBar.value = 1;
    else if (!this.progressBar.hasAttribute("value")) this.progressBar.value = 0;
    this.progressText.textContent = finishedSummary(end);
    this.syncActions();
    await destPane.reload();
    destPane.focus();
  }

  private async cancelRunning(): Promise<void> {
    const running = this.running;
    if (running === null) return;
    this.progressCancel.disabled = true;
    this.progressText.textContent = "Cancelling…";
    await this.backend.cancel(running.id).catch(() => undefined);
  }

  async requestClose(): Promise<void> {
    if (this.closed) return;
    if (this.running !== null) {
      const stop = await confirmDialog({
        title: "Stop the transfer?",
        message: "A transfer is still running. Closing stops it; the file being copied is removed.",
        confirmLabel: "Stop and close",
        cancelLabel: "Keep copying",
      });
      if (!stop || this.closed) return;
    }
    this.close();
  }

  /** Closes at once. A running transfer is cancelled: with no popup left
   *  there is nothing to show its progress or let the user stop it. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.running !== null) void this.backend.cancel(this.running.id).catch(() => undefined);
    this.settleConflict(null);
    this.dialog.close();
    this.dialog.remove();
    if (openDialog === this) openDialog = null;
    this.previousFocus?.focus();
  }
}

/**
 * Opens the popup for one SSH host. While it is open for the same host the
 * existing popup is focused; a different host replaces an idle popup.
 */
export function openTransferDialog(options: TransferDialogOptions): TransferDialog {
  const current = openDialog;
  if (current?.isOpen) {
    const same =
      current.ssh.host === options.ssh.host &&
      (current.ssh.port ?? 22) === (options.ssh.port ?? 22) &&
      current.ssh.username === options.ssh.username;
    if (same) {
      current.focus();
      return current;
    }
    current.close();
  }
  openDialog = new TransferDialog(options);
  return openDialog;
}
