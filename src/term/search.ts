// Find-in-terminal overlay (Ctrl+Shift+F). Ported from the earlier Windows UI
// branch, reduced to a floating bar at the pane's top-right so it never
// changes the terminal's size (no refit, no SIGWINCH to the remote).
import { SearchAddon } from "@xterm/addon-search";
import type { IDisposable, Terminal } from "@xterm/xterm";

const DECORATIONS = {
  matchBackground: "#554600",
  matchBorder: "#d8c567",
  matchOverviewRuler: "#d8c567",
  activeMatchBackground: "#284b7c",
  activeMatchBorder: "#93c5fd",
  activeMatchColorOverviewRuler: "#93c5fd",
};

/** Pane-owned search bar; the addon is bound to the pane's CURRENT Terminal. */
export class TerminalSearch {
  private readonly bar = document.createElement("div");
  private readonly input = document.createElement("input");
  private readonly matchCase = document.createElement("input");
  private readonly status = document.createElement("span");
  private addon: SearchAddon | null = null;
  private results: IDisposable | null = null;
  private composing = false;
  private opened = false;

  constructor(
    host: HTMLElement,
    private term: Terminal,
    private readonly focusTerminal: () => void,
  ) {
    this.bar.className = "terminal-search";
    this.bar.hidden = true;
    this.bar.setAttribute("role", "search");
    this.bar.setAttribute("aria-label", "Find in terminal");
    this.input.type = "search";
    this.input.placeholder = "Find";
    this.input.setAttribute("aria-label", "Find in this terminal");
    this.input.autocomplete = "off";
    this.input.spellcheck = false;
    this.input.maxLength = 1024;
    const caseLabel = document.createElement("label");
    caseLabel.title = "Match case";
    this.matchCase.type = "checkbox";
    this.matchCase.setAttribute("aria-label", "Match case");
    caseLabel.append(this.matchCase, "Aa");
    this.status.className = "terminal-search-status";
    this.status.setAttribute("role", "status");
    const prev = this.button("Previous match (Shift+Enter)", "↑", () => this.find(true));
    const next = this.button("Next match (Enter)", "↓", () => this.find(false));
    const close = this.button("Close (Escape)", "✕", () => this.close());
    this.bar.append(this.input, caseLabel, prev, next, this.status, close);
    host.append(this.bar);

    // Keys typed here must never reach the terminal or the app chords.
    this.bar.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (this.composing || event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        event.preventDefault();
        this.close();
      } else if (event.target === this.input && event.key === "Enter") {
        event.preventDefault();
        this.find(event.shiftKey);
      }
    });
    this.bar.addEventListener("mousedown", (event) => event.stopPropagation());
    this.input.addEventListener("compositionstart", () => { this.composing = true; });
    this.input.addEventListener("compositionend", () => {
      this.composing = false;
      this.find(false, true);
    });
    this.input.addEventListener("input", (event) => {
      if (!this.composing && !(event as InputEvent).isComposing) this.find(false, true);
    });
    this.matchCase.addEventListener("change", () => {
      this.term.clearSelection();
      this.find(false, true);
    });
  }

  get isOpen(): boolean {
    return this.opened;
  }

  private button(label: string, text: string, run: () => void): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.title = label;
    button.setAttribute("aria-label", label);
    button.addEventListener("click", run);
    return button;
  }

  open(): void {
    this.opened = true;
    this.bar.hidden = false;
    const selection = this.term.getSelection();
    if (selection && !selection.includes("\n")) this.input.value = selection;
    this.bind(this.term);
    this.input.focus();
    this.input.select();
  }

  /** (Re)attach to `term` — also called after the pane rebuilds its Terminal. */
  bind(term: Terminal): void {
    this.unbind();
    this.term = term;
    if (!this.opened) return;
    const addon = new SearchAddon({ highlightLimit: 1000 });
    this.addon = addon;
    term.loadAddon(addon);
    this.results = addon.onDidChangeResults((result) => {
      if (this.addon !== addon || !this.input.value || this.composing) return;
      if (result.resultCount <= 0) this.status.textContent = "No matches";
      else if (result.resultIndex < 0) this.status.textContent = `${result.resultCount}+`;
      else this.status.textContent = `${result.resultIndex + 1}/${result.resultCount}`;
    });
    this.find(false, true);
  }

  unbind(): void {
    this.results?.dispose();
    this.results = null;
    this.addon?.dispose();
    this.addon = null;
  }

  private find(reverse: boolean, incremental = false): void {
    if (!this.addon || this.composing) return;
    const query = this.input.value;
    if (!query) {
      this.addon.clearDecorations();
      this.term.clearSelection();
      this.status.textContent = "";
      return;
    }
    const options = { regex: false, caseSensitive: this.matchCase.checked, incremental, decorations: DECORATIONS };
    const found = reverse ? this.addon.findPrevious(query, options) : this.addon.findNext(query, options);
    if (!found) this.status.textContent = "No matches";
  }

  close(): void {
    if (!this.opened) return;
    this.opened = false;
    this.unbind();
    this.term.clearSelection();
    this.bar.hidden = true;
    this.focusTerminal();
  }

  dispose(): void {
    this.opened = false;
    this.unbind();
    this.bar.remove();
  }
}
