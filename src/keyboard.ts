export type ShortcutPlatform = "windows" | "macos" | "other";

type PlatformSource = {
  readonly platform?: string;
  readonly userAgent?: string;
  readonly userAgentData?: { readonly platform?: string };
};

export function detectShortcutPlatform(
  source: PlatformSource | undefined = typeof navigator === "undefined" ? undefined : navigator,
): ShortcutPlatform {
  const value = `${source?.userAgentData?.platform ?? ""} ${source?.platform ?? ""} ${source?.userAgent ?? ""}`;
  if (/mac|iphone|ipad|ipod/i.test(value)) return "macos";
  if (/win/i.test(value)) return "windows";
  return "other";
}

const END_ENTER_WINDOW_MS = 80;

export class CompositionGuard {
  private composing = false;
  private endedAt: number | null = null;

  start(): void {
    this.composing = true;
    this.endedAt = null;
  }

  end(timeStamp: number): void {
    this.composing = false;
    this.endedAt = timeStamp;
  }

  reset(): void {
    this.composing = false;
    this.endedAt = null;
  }

  isComposing(event: KeyboardEvent): boolean {
    return this.composing || event.isComposing || event.keyCode === 229;
  }

  shouldSuppress(event: KeyboardEvent): boolean {
    if (this.isComposing(event)) return true;
    if (event.key !== "Enter" || this.endedAt === null) return false;

    const elapsed = event.timeStamp - this.endedAt;
    this.endedAt = null;
    return elapsed >= 0 && elapsed <= END_ENTER_WINDOW_MS;
  }
}

export function isEditableShortcutTarget(target: EventTarget | null): boolean {
  if (target === null) return false;
  const nodeName = Reflect.get(target, "nodeName");
  const className = Reflect.get(target, "className");
  const isXtermTextarea =
    typeof className === "string" && className.split(/\s+/).includes("xterm-helper-textarea");
  if (isXtermTextarea) return false;
  if (typeof nodeName === "string" && ["INPUT", "TEXTAREA", "SELECT"].includes(nodeName.toUpperCase())) {
    return true;
  }
  return Reflect.get(target, "isContentEditable") === true;
}

export function isTargetInsideModal(target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  return target.closest('dialog[open], [role="dialog"], [aria-modal="true"]') !== null;
}

export function hasOpenModal(): boolean {
  return (
    typeof document !== "undefined" &&
    document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') !== null
  );
}
