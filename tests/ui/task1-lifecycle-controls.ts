import type { CloseScenario } from "../manual/close-lifecycle-fixture";
import "../manual/close-lifecycle-fixture";

function requiredElement<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (element === null) throw new TypeError(`Missing fixture control ${selector}`);
  return element;
}

const status = requiredElement<HTMLElement>("#control-status");
const scenarios = new Map<string, CloseScenario>([
  ["delayed", "delayed"],
  ["duplicate", "duplicate"],
  ["close-error", "close-error"],
  ["reap-error", "reap-error"],
  ["renderer-error", "renderer-error"],
]);

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-start-scenario]")) {
  button.addEventListener("click", () => {
    const name = button.dataset.startScenario;
    const scenario = name === undefined ? undefined : scenarios.get(name);
    if (scenario === undefined) throw new TypeError("Unknown lifecycle scenario");
    window.__closeFixture.start(scenario);
    status.textContent = `Started ${scenario}`;
  });
}

requiredElement<HTMLButtonElement>("#resolve-spawn").addEventListener("click", () => {
  window.__closeFixture.releaseSpawn();
  status.textContent = "Resolved delayed spawn";
});

requiredElement<HTMLButtonElement>("#resolve-close").addEventListener("click", () => {
  window.__closeFixture.releaseClose();
  status.textContent = "Resolved delayed close";
});

requiredElement<HTMLButtonElement>("#emit-late").addEventListener("click", () => {
  window.__closeFixture.emitLateEvents();
  status.textContent = "Emitted post-close events";
});

requiredElement<HTMLButtonElement>("#cleanup-fixture").addEventListener("click", async () => {
  await window.__closeFixture.cleanup();
  status.textContent = "Cleanup complete";
});
