export const TERMINAL_MIN_WIDTH = 400;
export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 560;
export const SIDEBAR_DEFAULT_WIDTH = 280;
export const FILE_PANEL_MIN_WIDTH = 300;
export const FILE_PANEL_MAX_WIDTH = 1000;
export const FILE_PANEL_DEFAULT_WIDTH = 460;

export interface ShellLayoutInput {
  viewportWidth: number;
  sidebarCollapsed: boolean;
  sidebarPreferredWidth: number;
  filePanelVisible: boolean;
  filePanelPreferredWidth: number;
}

export interface ShellLayout {
  sidebarMode: "column" | "collapsed" | "temporary-collapsed";
  sidebarWidth: number;
  filePanelMode: "hidden" | "column" | "drawer";
  filePanelWidth: number;
  terminalWidth: number;
}

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function clampSidebarPreference(width: number): number {
  return clamp(width, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH, SIDEBAR_DEFAULT_WIDTH);
}

export function clampFilePanelPreference(width: number): number {
  return clamp(width, FILE_PANEL_MIN_WIDTH, FILE_PANEL_MAX_WIDTH, FILE_PANEL_DEFAULT_WIDTH);
}

export function computeShellLayout(input: ShellLayoutInput): ShellLayout {
  const viewportWidth = Math.max(0, input.viewportWidth);
  const preferredSidebar = clampSidebarPreference(input.sidebarPreferredWidth);
  const preferredFiles = clampFilePanelPreference(input.filePanelPreferredWidth);
  const sidebarWouldFit = preferredSidebar + TERMINAL_MIN_WIDTH <= viewportWidth;
  const sidebarMode = input.sidebarCollapsed
    ? "collapsed"
    : sidebarWouldFit
      ? "column"
      : "temporary-collapsed";
  const sidebarWidth = sidebarMode === "column" ? preferredSidebar : 0;

  let filePanelMode: ShellLayout["filePanelMode"] = "hidden";
  if (input.filePanelVisible) {
    filePanelMode = sidebarWidth + preferredFiles + TERMINAL_MIN_WIDTH <= viewportWidth
      ? "column"
      : "drawer";
  }
  const filePanelWidth = filePanelMode === "drawer"
    ? Math.min(preferredFiles, viewportWidth)
    : preferredFiles;
  const fileColumnWidth = filePanelMode === "column" ? filePanelWidth : 0;

  return {
    sidebarMode,
    sidebarWidth,
    filePanelMode,
    filePanelWidth,
    terminalWidth: Math.max(0, viewportWidth - sidebarWidth - fileColumnWidth),
  };
}

export function resizeFromKeyboard(
  current: number,
  key: string,
  min: number,
  max: number,
): number | null {
  switch (key) {
    case "ArrowLeft":
      return Math.max(min, current - 10);
    case "ArrowRight":
      return Math.min(max, current + 10);
    case "Home":
      return min;
    case "End":
      return max;
    default:
      return null;
  }
}
