import type { Pane } from "../term/pane";

const KEYS = [
  ["Ctrl", "ctrl"], ["Alt", "alt"], ["Esc", "Escape"], ["Tab", "Tab"],
  ["Home", "Home"], ["B", "b"], ["Enter", "Enter"],
  ["C", "c"], ["D", "d"], ["Z", "z"], ["←", "ArrowLeft"],
  ["↓", "ArrowDown"], ["↑", "ArrowUp"], ["→", "ArrowRight"],
] as const;

export function mountMobileToolbar(
  center: HTMLElement,
  focusedPane: () => Pane | null,
): () => void {
  const toolbar = document.createElement("div");
  toolbar.id = "mobile-keys";
  toolbar.className = "mobile-keys";
  toolbar.setAttribute("role", "group");
  toolbar.setAttribute("aria-label", "Terminal keys; Ctrl and Alt apply to the next key");
  const modifiers = new Map<string, HTMLButtonElement>();
  const sync = (): void => {
    const state = focusedPane()?.mobileModifiers;
    modifiers.get("ctrl")?.setAttribute("aria-pressed", String(state?.ctrl ?? false));
    modifiers.get("alt")?.setAttribute("aria-pressed", String(state?.alt ?? false));
  };
  for (const [label, key] of KEYS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "mobile-key";
    button.dataset.key = key;
    button.textContent = label;
    button.setAttribute("aria-label", key === "ctrl" || key === "alt" ? `${label}: next key` : key);
    let acceptedPointer: number | null = null;
    const activate = (): void => {
      const pane = focusedPane();
      if (!pane || pane.isComposing) return;
      if (key === "ctrl" || key === "alt") pane.toggleMobileModifier(key);
      else pane.sendMobileKey(key);
      sync();
    };
    button.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || !event.isPrimary) return;
      acceptedPointer = focusedPane()?.blocksMobileGesture(event.timeStamp) ? null : event.pointerId;
      button.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    button.addEventListener("pointercancel", () => { acceptedPointer = null; });
    button.addEventListener("pointerup", (event) => {
      const accepted = acceptedPointer === event.pointerId;
      acceptedPointer = null;
      const bounds = button.getBoundingClientRect();
      if (accepted && event.clientX >= bounds.left && event.clientX <= bounds.right &&
          event.clientY >= bounds.top && event.clientY <= bounds.bottom) activate();
    });
    button.addEventListener("click", (event) => {
      if (event instanceof PointerEvent && event.pointerType !== "") return;
      if (event.detail === 0) activate();
    });
    if (key === "ctrl" || key === "alt") modifiers.set(key, button);
    toolbar.append(button);
  }
  center.append(toolbar);
  center.addEventListener("mobile-modifiers", sync);
  sync();
  return sync;
}
