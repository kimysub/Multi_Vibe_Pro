import { resizeFromKeyboard } from "./shellLayout";

export interface PanelResizeOptions {
  min: number;
  max: number;
  direction: "left" | "right";
  getWidth: () => number;
  applyWidth: (width: number) => void;
  commitWidth: (width: number) => void;
  finishRepaint: () => void;
}

export function installPanelResizer(handle: HTMLElement, options: PanelResizeOptions): void {
  let activePointer: number | null = null;
  let startX = 0;
  let startWidth = 0;
  let currentWidth = 0;

  const syncAria = (width: number): void => {
    const bounded = Number.isFinite(width)
      ? Math.min(options.max, Math.max(options.min, width))
      : options.min;
    handle.setAttribute("aria-valuenow", String(Math.round(bounded)));
  };
  const apply = (width: number): void => {
    currentWidth = Math.min(options.max, Math.max(options.min, width));
    options.applyWidth(currentWidth);
    syncAria(currentWidth);
  };
  const finish = (commit: boolean): void => {
    if (activePointer === null) return;
    const pointerId = activePointer;
    activePointer = null;
    if (!commit) apply(startWidth);
    if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
    if (commit) options.commitWidth(currentWidth);
    options.finishRepaint();
  };

  handle.tabIndex = 0;
  handle.setAttribute("role", "separator");
  handle.setAttribute("aria-orientation", "vertical");
  handle.setAttribute("aria-valuemin", String(options.min));
  handle.setAttribute("aria-valuemax", String(options.max));
  const renderedWidth = options.getWidth();
  const inlineWidth = Number.parseFloat(handle.parentElement?.style.width ?? "");
  syncAria(renderedWidth > 0 ? renderedWidth : inlineWidth);

  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || activePointer !== null) return;
    event.preventDefault();
    activePointer = event.pointerId;
    startX = event.clientX;
    startWidth = options.getWidth();
    currentWidth = startWidth;
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener("pointermove", (event) => {
    if (event.pointerId !== activePointer) return;
    const delta = event.clientX - startX;
    apply(startWidth + (options.direction === "right" ? delta : -delta));
  });
  handle.addEventListener("pointerup", (event) => {
    if (event.pointerId === activePointer) finish(true);
  });
  handle.addEventListener("pointercancel", (event) => {
    if (event.pointerId === activePointer) finish(false);
  });
  handle.addEventListener("lostpointercapture", (event) => {
    if (event.pointerId === activePointer) finish(false);
  });
  handle.addEventListener("keydown", (event) => {
    let key = event.key;
    if (options.direction === "left") {
      if (key === "ArrowLeft") key = "ArrowRight";
      else if (key === "ArrowRight") key = "ArrowLeft";
    }
    const next = resizeFromKeyboard(options.getWidth(), key, options.min, options.max);
    if (next === null) return;
    event.preventDefault();
    apply(next);
    options.commitWidth(currentWidth);
    options.finishRepaint();
  });
}
