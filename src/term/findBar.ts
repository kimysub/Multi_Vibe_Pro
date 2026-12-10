// Find in a terminal's screen + scrollback (Ctrl+Shift+F).
//
// The matching itself is xterm's SearchAddon. This module adds:
//   • smart case: a query with a capital letter is case-sensitive, otherwise not;
//   • the bar: Enter = next, Shift+Enter = previous, Esc = close and hand the
//     keyboard back to the terminal, live "n/m" count.
// The bar is a plain <input>, so the global chord handler already ignores keys
// typed into it (isEditableShortcutTarget) and IME composition works as in any
// text field.

export interface FindOptions {
  readonly caseSensitive: boolean;
}

/** Smart case: any uppercase letter (any script that has case) → case-sensitive. */
export function smartCase(query: string): FindOptions {
  return { caseSensitive: /\p{Lu}/u.test(query) };
}

/** The bar's count text for an xterm search result event. */
export function resultLabel(query: string, index: number, count: number): string {
  if (query === "") return "";
  if (count === 0) return "No results";
  if (index < 0) return `${count}+ matches`; // past the highlight limit: no index
  return `${index + 1}/${count}`;
}

export interface FindPort {
  findNext(query: string, opts: FindOptions & { incremental: boolean }): boolean;
  findPrevious(query: string, opts: FindOptions): boolean;
  clear(): void;
  /** Return the keyboard to the terminal. */
  focusTerminal(): void;
}

export class FindBar {
  readonly root: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly count: HTMLElement;
  private readonly port: FindPort;

  constructor(host: HTMLElement, port: FindPort) {
    this.port = port;
    this.root = document.createElement("div");
    this.root.className = "find-bar";
    this.root.hidden = true;
    this.root.setAttribute("role", "search");

    this.input = document.createElement("input");
    this.input.type = "text";
    this.input.className = "find-input";
    this.input.placeholder = "Find";
    this.input.spellcheck = false;
    this.input.setAttribute("aria-label", "Find in terminal");

    this.count = document.createElement("span");
    this.count.className = "find-count";
    this.count.setAttribute("aria-live", "polite");

    const button = (text: string, label: string, onClick: () => void): HTMLButtonElement => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "find-button";
      b.textContent = text;
      b.title = label;
      b.setAttribute("aria-label", label);
      b.addEventListener("click", onClick);
      return b;
    };

    this.root.append(
      this.input,
      this.count,
      button("↑", "Previous match (Shift+Enter)", () => this.step(-1)),
      button("↓", "Next match (Enter)", () => this.step(1)),
      button("✕", "Close (Esc)", () => this.close()),
    );

    this.input.addEventListener("input", () => {
      const query = this.input.value;
      if (query === "") {
        this.port.clear();
        this.count.textContent = "";
        return;
      }
      this.port.findNext(query, { ...smartCase(query), incremental: true });
    });
    this.input.addEventListener("keydown", (event) => {
      // Never act on a key that belongs to an IME composition (Enter that
      // commits a Hangul syllable must not also jump to the next match).
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter") {
        event.preventDefault();
        this.step(event.shiftKey ? -1 : 1);
      } else if (event.key === "Escape") {
        event.preventDefault();
        this.close();
      }
      event.stopPropagation();
    });

    host.append(this.root);
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open(seed?: string): void {
    this.root.hidden = false;
    if (seed && !seed.includes("\n")) this.input.value = seed;
    this.input.focus();
    this.input.select();
    if (this.input.value) this.port.findNext(this.input.value, { ...smartCase(this.input.value), incremental: true });
  }

  close(): void {
    if (this.root.hidden) return;
    this.root.hidden = true;
    this.port.clear();
    this.count.textContent = "";
    this.port.focusTerminal();
  }

  /** Re-run the open query (the terminal was rebuilt and lost its highlights). */
  refresh(): void {
    if (this.root.hidden || this.input.value === "") return;
    this.port.findNext(this.input.value, { ...smartCase(this.input.value), incremental: true });
  }

  /** Show the result count (wired to SearchAddon.onDidChangeResults). */
  showResults(index: number, count: number): void {
    this.count.textContent = resultLabel(this.input.value, index, count);
  }

  dispose(): void {
    this.root.remove();
  }

  private step(direction: 1 | -1): void {
    const query = this.input.value;
    if (query === "") return;
    if (direction === 1) this.port.findNext(query, { ...smartCase(query), incremental: false });
    else this.port.findPrevious(query, smartCase(query));
  }
}
