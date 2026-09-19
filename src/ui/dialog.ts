import "./dialog.css";
import { CompositionGuard } from "../keyboard";

export interface ConfirmDialogOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  targetSessionId?: string;
}

export interface PromptDialogOptions extends ConfirmDialogOptions {
  initialValue?: string;
  inputLabel: string;
}

let dialogQueue: Promise<void> = Promise.resolve();

export function confirmDialog(options: ConfirmDialogOptions): Promise<boolean> {
  return enqueueDialog(() => showConfirmDialog(options));
}

export function promptDialog(options: PromptDialogOptions): Promise<string | null> {
  return enqueueDialog(() => showPromptDialog(options));
}

function enqueueDialog<T>(show: () => Promise<T>): Promise<T> {
  const result = dialogQueue.then(show);
  dialogQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

function createDialog(options: ConfirmDialogOptions): {
  dialog: HTMLDialogElement;
  actions: HTMLDivElement;
  cancel: HTMLButtonElement;
  previousFocus: HTMLElement | null;
  composition: CompositionGuard;
  cleanupComposition: () => void;
} {
  
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const dialog = document.createElement("dialog");
  dialog.className = "app-dialog";
  dialog.dataset.appDialog = "true";
  if (options.targetSessionId !== undefined) {
    dialog.dataset.targetSessionId = options.targetSessionId;
  }
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  // Without this, a press landing on the dialog box itself focuses the <dialog>
  // element and steals focus from the focused action (double-click reproduces it).
  dialog.addEventListener("mousedown", (event) => {
    if (event.target === dialog) event.preventDefault();
  });

  const title = document.createElement("h2");
  title.className = "app-dialog-title";
  title.id = `dialog-title-${crypto.randomUUID()}`;
  title.textContent = options.title;
  dialog.setAttribute("aria-labelledby", title.id);

  const message = document.createElement("p");
  message.className = "app-dialog-message";
  message.id = `dialog-message-${crypto.randomUUID()}`;
  message.textContent = options.message;
  dialog.setAttribute("aria-describedby", message.id);

  const actions = document.createElement("div");
  actions.className = "app-dialog-actions";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "app-dialog-button";
  cancel.textContent = options.cancelLabel ?? "Cancel";
  dialog.append(title, message, actions);
  document.body.appendChild(dialog);
  const composition = new CompositionGuard();
  const onCompositionStart = (): void => composition.start();
  const onCompositionEnd = (event: CompositionEvent): void => composition.end(event.timeStamp);
  dialog.addEventListener("compositionstart", onCompositionStart);
  dialog.addEventListener("compositionend", onCompositionEnd);
  // A press on the dialog's own chrome (padding, title, message) is not a press
  // on a control, so the browser moves focus off the focused button and onto the
  // modal itself. Keep the pointer press from stealing focus so the keyboard
  // affordance stays on a real control; presses on controls are untouched.
  dialog.addEventListener("mousedown", (event) => {
    const target = event.target;
    const control =
      target instanceof HTMLElement
        ? target.closest("button, input, textarea, select, a[href]")
        : null;
    if (control === null) event.preventDefault();
  });
  const cleanupComposition = (): void => {
    dialog.removeEventListener("compositionstart", onCompositionStart);
    dialog.removeEventListener("compositionend", onCompositionEnd);
    composition.reset();
  };
  return { dialog, actions, cancel, previousFocus, composition, cleanupComposition };
}

function showConfirmDialog(options: ConfirmDialogOptions): Promise<boolean> {
  const { dialog, actions, cancel, previousFocus, composition, cleanupComposition } =
    createDialog(options);
  const confirm = document.createElement("button");
  confirm.type = "button";
  confirm.className = "app-dialog-button app-dialog-button-danger";
  confirm.textContent = options.confirmLabel ?? "Close pane";
  actions.append(cancel, confirm);

  const result = new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (confirmed: boolean): void => {
      if (settled) return;
      settled = true;
      cleanupComposition();
      dialog.close();
      dialog.remove();
      previousFocus?.focus();
      resolve(confirmed);
    };

    cancel.addEventListener("click", () => finish(false));
    confirm.addEventListener("click", () => finish(true));
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      finish(false);
    });
    dialog.addEventListener("keydown", (event) => {
      if (composition.shouldSuppress(event)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        finish(false);
        return;
      }
      if (event.key !== "Tab") return;
      const ordered = [cancel, confirm];
      const current = ordered.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.shiftKey ? (current <= 0 ? ordered.length - 1 : current - 1) : (current + 1) % ordered.length;
      event.preventDefault();
      ordered[next].focus();
    });
  });

  dialog.showModal();
  cancel.focus();
  return result;
}

function showPromptDialog(options: PromptDialogOptions): Promise<string | null> {
  const { dialog, actions, cancel, previousFocus, composition, cleanupComposition } =
    createDialog(options);
  const label = document.createElement("label");
  label.className = "app-dialog-input-label";
  label.textContent = options.inputLabel;
  const input = document.createElement("input");
  input.className = "app-dialog-input";
  input.type = "text";
  input.value = options.initialValue ?? "";
  label.appendChild(input);
  dialog.insertBefore(label, actions);

  const confirm = document.createElement("button");
  confirm.type = "button";
  confirm.className = "app-dialog-button";
  confirm.textContent = options.confirmLabel ?? "Save";
  actions.append(cancel, confirm);

  const result = new Promise<string | null>((resolve) => {
    let settled = false;
    const finish = (value: string | null): void => {
      if (settled) return;
      settled = true;
      cleanupComposition();
      dialog.close();
      dialog.remove();
      previousFocus?.focus();
      resolve(value);
    };
    cancel.addEventListener("click", () => finish(null));
    confirm.addEventListener("click", () => finish(input.value));
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      finish(null);
    });
    dialog.addEventListener("keydown", (event) => {
      if (composition.shouldSuppress(event)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        finish(null);
        return;
      }
      if (event.key === "Enter" && document.activeElement === input) {
        event.preventDefault();
        finish(input.value);
        return;
      }
      if (event.key !== "Tab") return;
      const ordered: HTMLElement[] = [cancel, input, confirm];
      const current = ordered.indexOf(document.activeElement as HTMLElement);
      const next = event.shiftKey ? (current <= 0 ? ordered.length - 1 : current - 1) : (current + 1) % ordered.length;
      event.preventDefault();
      ordered[next].focus();
    });
  });
  dialog.showModal();
  cancel.focus();
  return result;
}
