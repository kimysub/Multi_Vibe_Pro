import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import { createPane } from "./term/pane";

// Bootstrap: a single full-window terminal pane. Multi-pane tiling (the ported
// PaneLayout tree) + keyboard chords land in W7.
window.addEventListener("DOMContentLoaded", () => {
  const container = document.getElementById("terminal");
  if (container) {
    createPane(container).catch((err) => console.error("failed to create pane:", err));
  }
});
