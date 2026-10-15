export function installMobileViewport(shell: HTMLElement): void {
  const touch = window.matchMedia("(pointer: coarse) and (hover: none)");
  const androidTouch = /Android/.test(navigator.userAgent) && navigator.maxTouchPoints > 0;
  let pending = 0;
  const update = (): void => {
    pending = 0;
    const viewport = window.visualViewport;
    const touchInput = touch.matches || androidTouch;
    shell.classList.toggle("touch-terminal", touchInput);
    if (!touchInput || !viewport || viewport.scale !== 1) {
      shell.style.removeProperty("--visible-height");
      shell.style.removeProperty("--visible-top");
      return;
    }
    shell.style.setProperty("--visible-height", `${viewport.height}px`);
    shell.style.setProperty("--visible-top", `${viewport.offsetTop}px`);
  };
  const schedule = (): void => {
    if (!pending) pending = requestAnimationFrame(update);
  };
  window.visualViewport?.addEventListener("resize", schedule);
  window.visualViewport?.addEventListener("scroll", schedule);
  window.addEventListener("resize", schedule);
  touch.addEventListener("change", schedule);
  update();
}
