// Focus model + per-pane input registry (≙ the Swift `PaneRouter`).
//
// Tracks WHICH pane is focused and holds each live pane's input sink (a closure
// that writes bytes to that pane's session). Keyboard chords and ToDo-style
// dispatch target the focused pane. Registration order (most recent last) makes
// focus failover deterministic when the focused pane unregisters.

export type InputSink = (data: Uint8Array) => void;

export interface PaneRegistration {
  /** Human-readable pane title (shown in chrome / dispatch confirmations). */
  title: string;
  /** Writes bytes to that pane's session. */
  sink: InputSink;
}

export type FocusListener = (focusedId: string | null) => void;

export class PaneRouter {
  private focusedId: string | null = null;
  private readonly registrations = new Map<string, PaneRegistration>();
  /** Registration order (most recent last) for deterministic failover. */
  private order: string[] = [];
  private readonly listeners = new Set<FocusListener>();

  /** Subscribe to focus changes; returns an unsubscribe function. */
  onFocusChange(listener: FocusListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const l of this.listeners) l(this.focusedId);
  }

  register(id: string, reg: PaneRegistration): void {
    this.registrations.set(id, reg);
    this.order = this.order.filter((x) => x !== id);
    this.order.push(id);
    if (this.focusedId === null) {
      this.focusedId = id;
      this.notify();
    }
  }

  unregister(id: string): void {
    this.registrations.delete(id);
    this.order = this.order.filter((x) => x !== id);
    if (this.focusedId === id) {
      this.focusedId = this.order.length > 0 ? this.order[this.order.length - 1] : null;
      this.notify();
    }
  }

  focus(id: string): void {
    if (this.focusedId === id) return;
    if (!this.registrations.has(id)) return;
    this.focusedId = id;
    this.notify();
  }

  get focusedSessionId(): string | null {
    return this.focusedId;
  }

  isFocused(id: string): boolean {
    return this.focusedId === id;
  }

  titleOf(id: string): string | undefined {
    return this.registrations.get(id)?.title;
  }

  /** True when there is a focused pane with a live input sink to dispatch into. */
  get canDispatch(): boolean {
    return this.focusedId !== null && this.registrations.has(this.focusedId);
  }

  /** Send raw bytes to the focused pane. Returns false if there is no live target. */
  dispatch(data: Uint8Array): boolean {
    if (this.focusedId === null) return false;
    const reg = this.registrations.get(this.focusedId);
    if (!reg) return false;
    reg.sink(data);
    return true;
  }
}
