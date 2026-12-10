// Agent attention: which panes are asking for the person.
//
// A CLI agent (Claude Code, Codex, …) that finishes a turn or waits for an
// approval says so with a terminal notification: OSC 9 (iTerm2 style), OSC 777
// (`notify;title;body`, rxvt/Ghostty style), OSC 99 (kitty, possibly chunked),
// or a plain BEL. This module turns those into one "needs you" mark per pane.
//
// Rules (idea from doriterm's attention model, reimplemented here):
//   • A signal from the pane the person is looking at raises nothing.
//   • A pane already marked keeps its FIRST mark (its place in the queue); a
//     later OSC message may replace a bell's empty text, nothing else changes.
//   • Looking at the pane clears its mark, so the next signal asks again.
//
// Pure: no DOM, no xterm. Pane feeds raw OSC payloads in; Workstation owns the
// tracker and decides what "looking at" means.

export type AttentionSource = "osc9" | "osc777" | "osc99" | "bell";

export interface AttentionSignal {
  readonly source: AttentionSource;
  /** Human-readable text; empty for a bell or a payload-less notification. */
  readonly message: string;
}

export interface AttentionEntry extends AttentionSignal {
  readonly sessionId: string;
  readonly at: number;
  /** Raise order; the queue is oldest first. */
  readonly seq: number;
}

/** The most text kept from one notification (a status line, not a document). */
export const MESSAGE_MAX = 200;

const clip = (text: string): string => {
  const flat = text.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  return flat.length > MESSAGE_MAX ? `${flat.slice(0, MESSAGE_MAX - 1)}…` : flat;
};

/**
 * OSC 9 payload → signal. ConEmu/Windows Terminal overload OSC 9 with numeric
 * sub-commands (`9;4;st;pr` progress, `9;9;cwd`, …); those are not
 * notifications and yield null.
 */
export function parseOsc9(data: string): AttentionSignal | null {
  if (/^(?:[1-9]|1[0-2])(?:;|$)/.test(data)) return null;
  return { source: "osc9", message: clip(data) };
}

/** OSC 777 payload → signal. Only the `notify;title;body` form is a notification. */
export function parseOsc777(data: string): AttentionSignal | null {
  const parts = data.split(";");
  if (parts[0] !== "notify") return null;
  const title = parts[1] ?? "";
  const body = parts.slice(2).join(";");
  const message = title && body ? `${title}: ${body}` : title || body;
  return { source: "osc777", message: clip(message) };
}

const decodeBase64Utf8 = (text: string): string => {
  try {
    const binary = atob(text);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
};

/**
 * Kitty's OSC 99 desktop-notification protocol: `metadata;payload`, metadata a
 * `:`-separated list of `k=v`. A notification can arrive in chunks sharing an
 * `i=` id, `d=0` meaning "more to come"; `p=title|body` says which part the
 * payload is; `e=1` means the payload is base64. Queries (`p=?`) and control
 * messages (`p=close`, `p=alive`, …) are not notifications.
 */
export class Osc99Assembler {
  private readonly pending = new Map<string, { title: string; body: string }>();
  /** Unfinished notifications kept at once; the oldest is dropped past this. */
  static readonly MAX_PENDING = 16;

  feed(data: string): AttentionSignal | null {
    const split = data.indexOf(";");
    const meta = split < 0 ? data : data.slice(0, split);
    const raw = split < 0 ? "" : data.slice(split + 1);
    const keys = new Map<string, string>();
    for (const pair of meta.split(":")) {
      const eq = pair.indexOf("=");
      if (eq > 0) keys.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
    const part = keys.get("p") ?? "title";
    if (part !== "title" && part !== "body") return null;
    const id = keys.get("i") ?? "";
    const text = keys.get("e") === "1" ? decodeBase64Utf8(raw) : raw;
    const acc = this.pending.get(id) ?? { title: "", body: "" };
    acc[part] += text;
    if (keys.get("d") === "0") {
      if (id) {
        // unnamed chunks cannot be joined; a program that never finishes its
        // chunks must not grow this map without bound
        this.pending.delete(id);
        this.pending.set(id, acc);
        if (this.pending.size > Osc99Assembler.MAX_PENDING) {
          const oldest = this.pending.keys().next().value;
          if (oldest !== undefined) this.pending.delete(oldest);
        }
      }
      return null;
    }
    this.pending.delete(id);
    const message = acc.title && acc.body ? `${acc.title}: ${acc.body}` : acc.title || acc.body;
    return { source: "osc99", message: clip(message) };
  }
}

export type AttentionListener = (entries: readonly AttentionEntry[]) => void;

export class AttentionTracker {
  private readonly entries = new Map<string, AttentionEntry>();
  private readonly listeners = new Set<AttentionListener>();
  private seq = 0;

  /**
   * Record a signal from `sessionId`. Returns true only when the pane became
   * newly marked — the caller's cue for a desktop notification.
   */
  signal(sessionId: string, signal: AttentionSignal, viewed: boolean, now: number = Date.now()): boolean {
    if (viewed) return false;
    const existing = this.entries.get(sessionId);
    if (existing) {
      if (!existing.message && signal.message) {
        this.entries.set(sessionId, { ...existing, source: signal.source, message: signal.message });
        this.emit();
      }
      return false;
    }
    this.seq += 1;
    this.entries.set(sessionId, { ...signal, sessionId, at: now, seq: this.seq });
    this.emit();
    return true;
  }

  /** The person looked at `sessionId` (or it went away): drop its mark. */
  clear(sessionId: string | null): boolean {
    if (sessionId === null || !this.entries.delete(sessionId)) return false;
    this.emit();
    return true;
  }

  has(sessionId: string): boolean {
    return this.entries.has(sessionId);
  }

  get(sessionId: string): AttentionEntry | undefined {
    return this.entries.get(sessionId);
  }

  /** Every marked pane, oldest first. */
  list(): AttentionEntry[] {
    return [...this.entries.values()].sort((a, b) => a.seq - b.seq);
  }

  get size(): number {
    return this.entries.size;
  }

  /** The oldest marked pane other than `current`, or null when none waits. */
  next(current: string | null): string | null {
    return this.list().find((entry) => entry.sessionId !== current)?.sessionId ?? null;
  }

  /** How many marked panes each group holds, given a pane → group lookup. */
  countBy(groupOf: (sessionId: string) => string | null): Map<string, number> {
    const counts = new Map<string, number>();
    for (const id of this.entries.keys()) {
      const group = groupOf(id);
      if (group !== null) counts.set(group, (counts.get(group) ?? 0) + 1);
    }
    return counts;
  }

  subscribe(listener: AttentionListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    const snapshot = this.list();
    for (const listener of this.listeners) listener(snapshot);
  }
}
