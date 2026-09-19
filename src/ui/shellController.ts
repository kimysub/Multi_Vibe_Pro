import { installPanelResizer } from "./panelResize";
import {
  clampFilePanelPreference,
  clampSidebarPreference,
  computeShellLayout,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  type ShellLayout,
} from "./shellLayout";

export interface ShellControllerOptions {
  shell: HTMLElement;
  sidebar: HTMLElement;
  filePanel: HTMLElement;
  backdrop: HTMLButtonElement;
  boundaryToggle: HTMLButtonElement;
  sidebarResizer: HTMLElement;
  toolbarSidebarToggle: HTMLButtonElement;
  toolbarFilesToggle: HTMLButtonElement;
  sidebarCollapsed: boolean;
  sidebarWidth: number;
  filePanelVisible: boolean;
  filePanelWidth: number;
  persistSidebarCollapsed: (collapsed: boolean) => void;
  persistSidebarWidth: (width: number) => void;
  persistFilePanelVisible: (visible: boolean) => void;
  repaint: () => void;
  sidebarShortcutLabel?: string | null;
  filesShortcutLabel?: string | null;
}

export interface ShellController {
  closeFilePanel(): void;
  setFilePanelWidth(width: number): void;
  toggleSidebar(opener: HTMLElement): void;
  toggleFiles(opener: HTMLElement): void;
  refresh(): void;
}

export function createShellController(options: ShellControllerOptions): ShellController {
  let sidebarCollapsed = options.sidebarCollapsed;
  let sidebarWidth = clampSidebarPreference(options.sidebarWidth);
  let filePanelVisible = options.filePanelVisible;
  let filePanelWidth = clampFilePanelPreference(options.filePanelWidth);
  let drawer: "sidebar" | "files" | null = null;
  let restoreFocus: HTMLElement | null = null;
  let currentLayout: ShellLayout | null = null;
  options.sidebar.tabIndex = -1;

  const closeDrawer = (persistFiles: boolean): void => {
    if (drawer === "files" && persistFiles) {
      filePanelVisible = false;
      options.persistFilePanelVisible(false);
    }
    drawer = null;
    apply();
    restoreFocus?.focus();
    restoreFocus = null;
  };

  const apply = (): void => {
    const previous = currentLayout;
    currentLayout = computeShellLayout({
      viewportWidth: options.shell.clientWidth,
      sidebarCollapsed,
      sidebarPreferredWidth: sidebarWidth,
      filePanelVisible,
      filePanelPreferredWidth: filePanelWidth,
    });
    if (
      (previous === null || previous.filePanelMode === "column") &&
      currentLayout.filePanelMode === "drawer"
    ) {
      drawer = "files";
      restoreFocus = options.toolbarFilesToggle;
    }
    if (currentLayout.filePanelMode !== "drawer" && drawer === "files") drawer = null;
    if (currentLayout.sidebarMode !== "temporary-collapsed" && drawer === "sidebar") drawer = null;

    const sidebarDrawerOpen = drawer === "sidebar";
    const filesDrawerOpen = drawer === "files";
    const sidebarVisible = currentLayout.sidebarMode === "column" || sidebarDrawerOpen;
    const filesVisible = currentLayout.filePanelMode === "column" || filesDrawerOpen;
    options.shell.style.setProperty("--sidebar-width", `${currentLayout.sidebarWidth}px`);
    options.shell.style.setProperty("--sidebar-drawer-width", `${sidebarWidth}px`);
    options.sidebar.classList.toggle("collapsed", !sidebarVisible);
    options.sidebar.classList.toggle("drawer-open", sidebarDrawerOpen);
    options.sidebar.setAttribute("aria-hidden", String(!sidebarVisible));
    options.sidebarResizer.classList.toggle("collapsed", currentLayout.sidebarMode !== "column");
    options.filePanel.hidden = !filesVisible;
    options.filePanel.classList.toggle("drawer-open", filesDrawerOpen);
    options.filePanel.style.width = `${currentLayout.filePanelWidth}px`;
    options.backdrop.hidden = drawer === null;

    for (const toggle of [options.boundaryToggle, options.toolbarSidebarToggle]) {
      toggle.setAttribute("aria-expanded", String(sidebarVisible));
      toggle.classList.toggle("active", sidebarVisible);
      const action = sidebarVisible ? "Hide Sidebar" : "Show Sidebar";
      toggle.title = options.sidebarShortcutLabel
        ? `${action} (${options.sidebarShortcutLabel})`
        : action;
    }
    options.boundaryToggle.textContent = sidebarVisible ? "‹" : "›";
    options.toolbarFilesToggle.setAttribute("aria-expanded", String(filesVisible));
    options.toolbarFilesToggle.classList.toggle("active", filesVisible);
    const filesAction = filesVisible ? "Hide Files panel" : "Show Files panel";
    options.toolbarFilesToggle.title = options.filesShortcutLabel
      ? `${filesAction} (${options.filesShortcutLabel})`
      : filesAction;
    options.repaint();
  };

  const toggleSidebar = (opener: HTMLElement): void => {
    if (currentLayout?.sidebarMode === "temporary-collapsed") {
      if (drawer === "sidebar") {
        closeDrawer(false);
        return;
      }
      if (drawer === "files") {
        filePanelVisible = false;
        options.persistFilePanelVisible(false);
      }
      drawer = "sidebar";
      restoreFocus = opener;
      apply();
      options.sidebar.focus();
      return;
    }
    sidebarCollapsed = !sidebarCollapsed;
    options.persistSidebarCollapsed(sidebarCollapsed);
    if (!sidebarCollapsed) {
      const next = computeShellLayout({
        viewportWidth: options.shell.clientWidth,
        sidebarCollapsed,
        sidebarPreferredWidth: sidebarWidth,
        filePanelVisible,
        filePanelPreferredWidth: filePanelWidth,
      });
      if (next.sidebarMode === "temporary-collapsed") {
        if (drawer === "files") {
          filePanelVisible = false;
          options.persistFilePanelVisible(false);
        }
        drawer = "sidebar";
        restoreFocus = opener;
      }
    }
    apply();
    if (drawer === "sidebar") options.sidebar.focus();
  };

  const toggleFiles = (opener: HTMLElement): void => {
    const filesVisible = currentLayout?.filePanelMode === "column" || drawer === "files";
    if (filesVisible) {
      filePanelVisible = false;
      drawer = null;
      options.persistFilePanelVisible(false);
      apply();
      return;
    }
    filePanelVisible = true;
    const next = computeShellLayout({
      viewportWidth: options.shell.clientWidth,
      sidebarCollapsed,
      sidebarPreferredWidth: sidebarWidth,
      filePanelVisible,
      filePanelPreferredWidth: filePanelWidth,
    });
    if (next.filePanelMode === "drawer") {
      drawer = "files";
      restoreFocus = opener;
    }
    options.persistFilePanelVisible(true);
    apply();
    if (drawer === "files") options.filePanel.focus();
  };

  options.boundaryToggle.addEventListener("click", () => toggleSidebar(options.boundaryToggle));
  options.backdrop.addEventListener("click", () => closeDrawer(true));
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || drawer === null) return;
    event.preventDefault();
    closeDrawer(true);
  });
  window.addEventListener("resize", apply);

  installPanelResizer(options.sidebarResizer, {
    min: SIDEBAR_MIN_WIDTH,
    max: SIDEBAR_MAX_WIDTH,
    direction: "right",
    getWidth: () => sidebarWidth,
    applyWidth: (width) => {
      sidebarWidth = width;
      apply();
    },
    commitWidth: (width) => {
      sidebarWidth = width;
      options.persistSidebarWidth(width);
    },
    finishRepaint: options.repaint,
  });

  apply();
  return {
    closeFilePanel() {
      if (drawer === "files") {
        closeDrawer(true);
        return;
      }
      filePanelVisible = false;
      drawer = null;
      options.persistFilePanelVisible(false);
      apply();
    },
    setFilePanelWidth(width) {
      filePanelWidth = clampFilePanelPreference(width);
      apply();
    },
    toggleSidebar,
    toggleFiles,
    refresh: apply,
  };
}
