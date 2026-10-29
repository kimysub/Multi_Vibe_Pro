/** Touch-friendly selection of a frozen output snapshot. Nothing is copied on open. */
export function openCopyTextDialog(
  text: string,
  copy: (selection: string) => Promise<string>,
  restoreFocus: () => void,
): () => void {
  const dialog = document.createElement("dialog");
  dialog.className = "copy-text-dialog";
  dialog.setAttribute("aria-label", "Select terminal text to copy");
  const heading = document.createElement("h2");
  heading.textContent = "Select text to copy";
  const help = document.createElement("p");
  help.textContent = "No terminal text is selected. Select text below with touch handles or the keyboard. This is a snapshot of retained output; nothing here is sent to the terminal.";
  const area = document.createElement("textarea");
  area.readOnly = true;
  area.spellcheck = false;
  area.value = text;
  area.setAttribute("aria-label", "Terminal output snapshot");
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.textContent = text ? "Choose a range, then Copy selection." : "There is no retained terminal text to copy.";
  const actions = document.createElement("div");
  const selectAll = document.createElement("button");
  selectAll.textContent = "Select all";
  selectAll.addEventListener("click", () => { area.focus(); area.select(); });
  const copyButton = document.createElement("button");
  copyButton.textContent = "Copy selection";
  copyButton.addEventListener("click", async () => {
    const selection = area.value.slice(area.selectionStart, area.selectionEnd);
    if (!selection) { status.textContent = "Select some text first."; return; }
    copyButton.disabled = true;
    try { status.textContent = await copy(selection); }
    finally { copyButton.disabled = false; }
  });
  const close = document.createElement("button");
  close.textContent = "Close";
  close.addEventListener("click", () => dialog.close());
  for (const button of [selectAll, copyButton, close]) { button.type = "button"; button.className = "toolbar-button"; }
  actions.append(selectAll, copyButton, close);
  dialog.append(heading, help, area, status, actions);
  dialog.addEventListener("close", () => { dialog.remove(); restoreFocus(); }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  area.focus();
  area.setSelectionRange(0, 0);
  return () => { dialog.remove(); };
}
