export type MobileModifier = "ctrl" | "alt";

export interface MobileModifiers {
  readonly ctrl: boolean;
  readonly alt: boolean;
}

export function blocksMobileGesture(composing: boolean, elapsedSinceCompositionEnd: number): boolean {
  return composing || elapsedSinceCompositionEnd < 50;
}

const CURSORS: Readonly<Record<string, string>> = {
  ArrowUp: "A", ArrowDown: "B", ArrowRight: "C", ArrowLeft: "D",
  Home: "H", End: "F",
};

export function encodeMobileKey(
  key: string,
  modifiers: MobileModifiers,
  applicationCursor = false,
): string | null {
  const cursor = CURSORS[key];
  if (cursor) {
    const modifier = 1 + (modifiers.alt ? 2 : 0) + (modifiers.ctrl ? 4 : 0);
    if (modifier > 1) return `\u001b[1;${modifier}${cursor}`;
    return `\u001b${applicationCursor ? "O" : "["}${cursor}`;
  }
  const special: Readonly<Record<string, string>> = {
    Escape: "\u001b", Tab: "\t", Enter: "\r", Backspace: "\u007f",
  };
  let data = special[key];
  if (data === undefined) {
    if (key.length !== 1 || key.charCodeAt(0) < 32 || key.charCodeAt(0) > 126) return null;
    data = key;
    if (modifiers.ctrl) {
      const code = key.toUpperCase().charCodeAt(0);
      if (key === " " || key === "2") data = "\0";
      else if (key === "?" || key === "8") data = "\u007f";
      else if (code >= 64 && code <= 95) data = String.fromCharCode(code & 31);
      else return null;
    }
  }
  return modifiers.alt ? "\u001b" + data : data;
}

export class MobileKeyState {
  private ctrl = false;
  private alt = false;

  get modifiers(): MobileModifiers {
    return { ctrl: this.ctrl, alt: this.alt };
  }

  toggle(modifier: MobileModifier): void {
    this[modifier] = !this[modifier];
  }

  reset(): void {
    this.ctrl = false;
    this.alt = false;
  }

  consume(key: string, applicationCursor = false): string | null {
    const data = encodeMobileKey(key, this.modifiers, applicationCursor);
    if (data !== null) this.reset();
    return data;
  }

  transformInput(data: string, composing: boolean): string {
    if (composing || data.length !== 1 || data.charCodeAt(0) < 32 || data.charCodeAt(0) > 126) return data;
    return this.consume(data) ?? data;
  }
}
