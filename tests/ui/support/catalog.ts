export interface TestCatalogOptions {
  readonly sidebarCollapsed?: boolean;
  readonly sidebarWidth?: number;
  readonly filePanelWidth?: number;
  readonly filePanelVisible?: boolean;
  readonly projectName?: string;
}

export interface TestCatalog {
  readonly projects: readonly TestProject[];
  readonly sidebar_collapsed?: boolean;
  readonly sidebar_width?: number;
  readonly file_panel_width?: number;
  readonly file_panel_visible?: boolean;
}

interface TestProject {
  readonly id: string;
  readonly name: string;
  readonly kind: "local";
  readonly shell: string;
  readonly host: string;
  readonly port: number;
  readonly username: string;
  readonly root_directory: string;
  readonly sessions: readonly never[];
  readonly pane_layout: { readonly leaf: string };
  readonly focused_session_id: string;
  readonly todos: readonly never[];
}

export function isolatedCatalog(options: TestCatalogOptions = {}): TestCatalog {
  return {
    projects: [
      {
        id: "ui-project",
        name: options.projectName ?? "UI Fixture",
        kind: "local",
        shell: "",
        host: "",
        port: 22,
        username: "",
        root_directory: "",
        sessions: [],
        pane_layout: { leaf: "pane-1" },
        focused_session_id: "pane-1",
        todos: [],
      },
    ],
    sidebar_collapsed: options.sidebarCollapsed,
    sidebar_width: options.sidebarWidth,
    file_panel_width: options.filePanelWidth,
    file_panel_visible: options.filePanelVisible,
  };
}
