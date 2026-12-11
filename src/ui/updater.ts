// In-app updates: checked automatically on the first launch of each day, or on
// demand from the "Check for updates" button. When a newer signed build is
// published (the CI `latest` release's latest.json), the user is asked whether
// to install it now, because installing closes the app and every terminal in
// it. On "Install now" it is downloaded and installed, then the app restarts;
// on "Later" nothing is downloaded and the next check asks again.

import { check, type DownloadEvent, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { isTauriAvailable } from "../ipc.ts";

export const LAST_CHECK_KEY = "mvp:update-last-check";

/** Local calendar day as YYYY-MM-DD (the "first launch of the day" key). */
export function localDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** True when no successful check has been recorded for `today` yet. */
export function shouldAutoCheck(lastCheck: string | null, today: string): boolean {
  return lastCheck !== today;
}

/** Download progress as a whole percent, or null when the size is unknown. */
export function progressPercent(downloaded: number, total: number | undefined): number | null {
  if (!total || total <= 0) return null;
  return Math.min(100, Math.floor((downloaded / total) * 100));
}

export interface UpdaterDeps {
  check: () => Promise<Update | null>;
  relaunch: () => Promise<void>;
  /** Ask before installing `version`; false postpones (nothing is downloaded). */
  confirmInstall: (version: string) => Promise<boolean>;
  storage: Pick<Storage, "getItem" | "setItem">;
  now: () => Date;
  available: () => boolean;
}

const defaultDeps = (): UpdaterDeps => ({
  check: () => check(),
  relaunch: () => relaunch(),
  // Loaded on demand: the dialog module pulls in CSS, which only the app bundle can import.
  confirmInstall: async (version) =>
    (await import("./dialog.ts")).confirmDialog({
      title: "Update available",
      message: `Multi Vibe Pro ${version} is available. Download and install it now? The app will close, so running terminals end, and it restarts when the install finishes.`,
      confirmLabel: "Install now",
      cancelLabel: "Later",
    }),
  storage: window.localStorage,
  now: () => new Date(),
  available: isTauriAvailable,
});

export class UpdateController {
  private running = false;
  private clearTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly button: HTMLButtonElement;
  private readonly notice: HTMLElement;
  private readonly deps: UpdaterDeps;

  constructor(button: HTMLButtonElement, notice: HTMLElement, deps: UpdaterDeps = defaultDeps()) {
    this.button = button;
    this.notice = notice;
    this.deps = deps;
    button.addEventListener("click", () => { void this.run(true); });
    if (!deps.available()) {
      button.disabled = true;
      button.title = "Updates are available in the desktop app only.";
    }
  }

  /** Startup hook: check once per local day (silent unless an update is found). */
  async autoCheck(): Promise<void> {
    if (!this.deps.available()) return;
    const today = localDayKey(this.deps.now());
    if (!shouldAutoCheck(this.deps.storage.getItem(LAST_CHECK_KEY), today)) return;
    await this.run(false);
  }

  /** Check, then ask, and download + install + restart only when the user agrees. */
  async run(manual: boolean): Promise<void> {
    if (this.running || !this.deps.available()) return;
    this.running = true;
    this.button.disabled = true;
    try {
      if (manual) this.show("Checking for updates…");
      const update = await this.deps.check();
      this.deps.storage.setItem(LAST_CHECK_KEY, localDayKey(this.deps.now()));
      if (!update) {
        if (manual) this.show("Multi Vibe Pro is up to date.", 4000);
        else this.hide();
        return;
      }
      if (!(await this.deps.confirmInstall(update.version))) {
        this.show(`Update ${update.version} is available. Use "Check for updates" to install it.`, 8000);
        return;
      }
      await this.install(update);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn("update check failed:", message);
      if (manual) this.show(`Update failed: ${message}`, 8000, true);
    } finally {
      this.running = false;
      this.button.disabled = false;
    }
  }

  private async install(update: Update): Promise<void> {
    const label = `Updating to ${update.version}`;
    this.show(`${label}…`);
    let total: number | undefined;
    let downloaded = 0;
    await update.downloadAndInstall((event: DownloadEvent) => {
      if (event.event === "Started") {
        total = event.data.contentLength;
      } else if (event.event === "Progress") {
        downloaded += event.data.chunkLength;
        const percent = progressPercent(downloaded, total);
        this.show(percent === null ? `${label}…` : `${label}… ${percent}%`);
      } else {
        this.show(`Installing ${update.version}. The app will restart.`);
      }
    });
    // Windows exits for the installer before this line; elsewhere restart here.
    await this.deps.relaunch();
  }

  private show(text: string, clearAfterMs?: number, error = false): void {
    if (this.clearTimer) clearTimeout(this.clearTimer);
    this.clearTimer = null;
    this.notice.hidden = false;
    this.notice.textContent = text;
    this.notice.classList.toggle("error", error);
    if (clearAfterMs) this.clearTimer = setTimeout(() => this.hide(), clearAfterMs);
  }

  private hide(): void {
    this.notice.hidden = true;
    this.notice.textContent = "";
  }
}
