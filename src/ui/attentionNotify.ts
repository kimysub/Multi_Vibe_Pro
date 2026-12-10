// Desktop notification when a pane needs the person while they are in another
// app. Inside the window the pane ring, the sidebar count and the status bar
// already say it, so a notification there would only be noise.

import type { AttentionEntry } from "../term/attention";

const STORAGE_KEY = "mvp:attention-notify";

export interface NotifyPort {
  isPermissionGranted(): Promise<boolean>;
  requestPermission(): Promise<string>;
  send(title: string, body: string): void;
}

export interface NotifyContext {
  readonly windowFocused: boolean;
  readonly enabled: boolean;
}

/** Pure decision: notify only when enabled and the window is not in front. */
export function shouldNotify(ctx: NotifyContext): boolean {
  return ctx.enabled && !ctx.windowFocused;
}

const SOURCE_TEXT: Record<AttentionEntry["source"], string> = {
  osc9: "Notification",
  osc777: "Notification",
  osc99: "Notification",
  bell: "Bell",
};

/** Title + body for one raised mark. */
export function notificationText(entry: AttentionEntry, projectName: string | null): { title: string; body: string } {
  const title = projectName ? `Multi Vibe Pro — ${projectName}` : "Multi Vibe Pro";
  const body = entry.message || `${SOURCE_TEXT[entry.source]}: a pane needs you`;
  return { title, body };
}

export function notificationsEnabled(storage: Pick<Storage, "getItem"> = localStorage): boolean {
  try {
    return storage.getItem(STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setNotificationsEnabled(on: boolean, storage: Pick<Storage, "setItem"> = localStorage): void {
  try {
    storage.setItem(STORAGE_KEY, on ? "on" : "off");
  } catch {
    // storage unavailable: the choice lasts for this session only
  }
}

/** Lazily load the Tauri plugin so a plain-browser test page never imports it. */
export function tauriNotifyPort(): NotifyPort {
  const plugin = import("@tauri-apps/plugin-notification");
  plugin.catch(() => {}); // a failed load is reported (as false) at first use
  return {
    isPermissionGranted: async () => (await plugin).isPermissionGranted(),
    requestPermission: async () => (await plugin).requestPermission(),
    send: (title, body) => {
      void plugin.then((p) => p.sendNotification({ title, body })).catch(() => {});
    },
  };
}

export class AttentionNotifier {
  private permission: Promise<boolean> | null = null;
  private readonly port: NotifyPort;

  constructor(port: NotifyPort) {
    this.port = port;
  }

  /** Called for each newly raised mark. Never throws. */
  async notify(entry: AttentionEntry, projectName: string | null, ctx: NotifyContext): Promise<boolean> {
    if (!shouldNotify(ctx)) return false;
    try {
      if (!(await this.ensurePermission())) return false;
      const { title, body } = notificationText(entry, projectName);
      this.port.send(title, body);
      return true;
    } catch {
      return false;
    }
  }

  /** Ask once per session; a refusal is remembered until restart. */
  private ensurePermission(): Promise<boolean> {
    this.permission ??= (async () => {
      if (await this.port.isPermissionGranted()) return true;
      return (await this.port.requestPermission()) === "granted";
    })().catch(() => false);
    return this.permission;
  }
}
