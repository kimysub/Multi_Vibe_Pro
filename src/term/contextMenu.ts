import { cliOwnsContextMenu } from "./clipboard";

interface ClipboardMenuActions {
  isActive(): boolean;
  tracking(): boolean;
  focus(): void;
  copy(): void;
  paste(): void;
  nativePaste(text: string): void;
  cancel(): void;
}

/** Right-click opens explicit actions; it never reads or writes the clipboard. */
export function installClipboardMenu(container: HTMLElement, actions: ClipboardMenuActions): () => void {
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  let menu: HTMLDivElement | null = null;
  const close = (): void => { menu?.remove(); menu = null; };
  const terminalEvent = (event: Event): boolean =>
    event.target instanceof Element && !!event.target.closest(".xterm");
  const down = (event: MouseEvent): void => {
    if (!terminalEvent(event) || event.button !== 2) return;
    if (!cliOwnsContextMenu(actions.tracking(), event, isMac)) {
      event.preventDefault(); event.stopPropagation();
    }
    actions.focus();
  };
  const context = (event: MouseEvent): void => {
    if (!terminalEvent(event)) return;
    // Stop xterm's context handler relocating/selecting its hidden textarea.
    // CLI-owned mouse press/release reports still pass untouched.
    event.preventDefault(); event.stopPropagation(); close();
    if (cliOwnsContextMenu(actions.tracking(), event, isMac)) return;
    actions.focus();
    menu = document.createElement("div");
    menu.className = "terminal-clipboard-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "Terminal clipboard");
    for (const [label, activate] of [["Copy", actions.copy], ["Paste", actions.paste]] as const) {
      const button = document.createElement("button");
      button.type = "button"; button.textContent = label;
      button.setAttribute("role", "menuitem");
      button.addEventListener("click", () => {
        close();
        if (!actions.isActive()) return;
        actions.focus(); activate();
      });
      menu.append(button);
    }
    menu.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); actions.focus(); }
      if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        const buttons = Array.from(menu!.querySelectorAll("button"));
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
          : (index + (event.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length;
        buttons[next].focus();
      }
      if (event.key === "Tab") close();
    });
    document.body.append(menu);
    const rect = container.getBoundingClientRect();
    menu.style.left = `${Math.max(0, Math.min(event.clientX || rect.left, window.innerWidth - menu.offsetWidth))}px`;
    menu.style.top = `${Math.max(0, Math.min(event.clientY || rect.top, window.innerHeight - menu.offsetHeight))}px`;
    menu.querySelector("button")!.focus();
  };
  const paste = (event: ClipboardEvent): void => {
    if (!terminalEvent(event)) return;
    // OS/mobile menu paste is user-authorized. Consume before xterm's listeners.
    event.preventDefault(); event.stopPropagation();
    if (event.clipboardData) actions.nativePaste(event.clipboardData.getData("text/plain"));
  };
  const outside = (event: Event): void => { if (menu && event.target instanceof Node && !menu.contains(event.target)) close(); };
  const blur = (): void => { close(); actions.cancel(); };
  container.addEventListener("mousedown", down, true);
  container.addEventListener("contextmenu", context, true);
  container.addEventListener("paste", paste, true);
  document.addEventListener("pointerdown", outside, true);
  window.addEventListener("blur", blur);
  return () => {
    close();
    container.removeEventListener("mousedown", down, true);
    container.removeEventListener("contextmenu", context, true);
    container.removeEventListener("paste", paste, true);
    document.removeEventListener("pointerdown", outside, true);
    window.removeEventListener("blur", blur);
  };
}
