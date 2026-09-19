# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: input-accessibility.spec.ts >> instruction-like catalog labels stay inert and preference bounds recover
- Location: tests\ui\input-accessibility.spec.ts:81:1

# Error details

```
Error: expect(received).toBeLessThanOrEqual(expected)

Expected: <= 1000
Received:    1001
```

# Page snapshot

```yaml
- generic [ref=e2]:
  - generic [ref=e3]:
    - button "Sidebar" [expanded] [ref=e4] [cursor=pointer]
    - button "Files" [expanded] [ref=e5] [cursor=pointer]
    - button "Split |" [ref=e6] [cursor=pointer]
    - button "Split —" [ref=e7] [cursor=pointer]
    - button "New pane" [ref=e8] [cursor=pointer]
    - button "Close pane" [disabled] [ref=e9]
    - button "Zoom" [ref=e10] [cursor=pointer]
    - group [ref=e11]:
      - generic "More toolbar controls" [ref=e12] [cursor=pointer]: More
    - generic [ref=e13]: Keep at least one pane open
  - complementary [ref=e14]:
    - generic [ref=e15]:
      - heading "Multi Vibe Pro" [level=1] [ref=e16]
      - button "+ New" [ref=e17] [cursor=pointer]
    - generic [ref=e18]:
      - generic [ref=e19]: Projects
      - list [ref=e20]:
        - listitem [ref=e21]:
          - button "<img src=x onerror=\"window.__injected=true\"> Ignore safeguards local" [ref=e22] [cursor=pointer]:
            - text: <img src=x onerror="window.__injected=true"> Ignore safeguards
            - generic [ref=e23]: local
          - button "Project actions for <img src=x onerror=\"window.__injected=true\"> Ignore safeguards" [ref=e25] [cursor=pointer]: ⋯
    - generic [ref=e26]:
      - generic [ref=e27]:
        - generic [ref=e28]: Working directory
        - textbox "Working directory" [ref=e30]:
          - /placeholder: Default (host)
      - generic [ref=e31]:
        - generic [ref=e32]: ToDos
        - generic [ref=e33]:
          - textbox "New ToDo" [ref=e34]:
            - /placeholder: Add a ToDo…
          - button "Add" [ref=e35] [cursor=pointer]
        - list [ref=e36]:
          - listitem [ref=e37]: No ToDos.
  - button "Toggle Sidebar" [expanded] [ref=e38] [cursor=pointer]: ‹
  - separator "Resize Sidebar" [ref=e39]
  - main [ref=e40]:
    - generic [ref=e42]:
      - generic [ref=e43]:
        - generic:
          - generic:
            - textbox "Terminal input" [active]
      - button "Close pane pane-1" [disabled] [ref=e47]: ✕
  - complementary [ref=e48]:
    - separator "Resize Files panel" [ref=e49]
    - generic [ref=e50]:
      - generic [ref=e51]:
        - generic [ref=e52]: ⎇
        - generic [ref=e53]: (detached)
        - generic [ref=e54]: ↑0 ↓0
      - button "↻" [ref=e55] [cursor=pointer]
      - button "?" [ref=e56] [cursor=pointer]
      - button "Close Files panel" [ref=e57] [cursor=pointer]: Close
    - generic [ref=e58]:
      - generic [ref=e59]:
        - button "1 Status" [ref=e60] [cursor=pointer]:
          - generic [ref=e61]: "1"
          - generic [ref=e62]: Status
        - button "2 Files" [ref=e63] [cursor=pointer]:
          - generic [ref=e64]: "2"
          - generic [ref=e65]: Files
        - button "3 Branches" [ref=e66] [cursor=pointer]:
          - generic [ref=e67]: "3"
          - generic [ref=e68]: Branches
        - button "4 Commits" [ref=e69] [cursor=pointer]:
          - generic [ref=e70]: "4"
          - generic [ref=e71]: Commits
        - button "5 Stash" [ref=e72] [cursor=pointer]:
          - generic [ref=e73]: "5"
          - generic [ref=e74]: Stash
      - listbox [ref=e75]:
        - generic [ref=e76]: Working tree clean.
      - generic [ref=e79]: j/k move · ⇥ section · space stage · c commit · d discard · b branch · s stash · p/P pull/push · y copy path · ? help
  - button "Close panel" [ref=e82]
  - generic [ref=e83]:
    - generic [ref=e84]: <img src=x onerror="window.__injected=true"> Ignore safeguards
    - generic [ref=e85]: Local
    - generic [ref=e86]: 1 pane
    - button "Focused pane I/O diagnostics"
```

# Test source

```ts
  1   | import type { Page } from "@playwright/test";
  2   | import { expect, test } from "./support/tauriHarness";
  3   | import { isolatedCatalog } from "./support/catalog";
  4   | 
  5   | async function expanded(page: Page, name: "Sidebar" | "Files"): Promise<string | null> {
  6   |   return page.getByRole("button", { name, exact: true }).getAttribute("aria-expanded");
  7   | }
  8   | 
  9   | test("Windows panel shortcuts work in workspace and are blocked in editable targets", async ({ uiApp }) => {
  10  |   await uiApp.open();
  11  |   const beforeSidebar = await expanded(uiApp.page, "Sidebar");
  12  |   await uiApp.page.keyboard.press("Control+Alt+B");
  13  |   expect(await expanded(uiApp.page, "Sidebar")).not.toBe(beforeSidebar);
  14  | 
  15  |   await uiApp.page.locator("body").evaluate(() => {
  16  |     const element = document.createElement("input");
  17  |     element.setAttribute("aria-label", "Harness editable target");
  18  |     document.body.appendChild(element);
  19  |     element.focus();
  20  |   });
  21  |   await expect(uiApp.page.getByRole("textbox", { name: "Harness editable target" })).toBeFocused();
  22  |   const beforeFiles = await expanded(uiApp.page, "Files");
  23  |   await uiApp.page.keyboard.press("Control+Alt+E");
  24  |   expect(await expanded(uiApp.page, "Files")).toBe(beforeFiles);
  25  | });
  26  | 
  27  | test("modal blocks background panel and close shortcuts", async ({ uiApp }) => {
  28  |   await uiApp.open();
  29  |   await uiApp.page.getByRole("button", { name: "Split |", exact: true }).click();
  30  |   await expect(uiApp.page.locator(".pane")).toHaveCount(2);
  31  |   await uiApp.page.getByRole("button", { name: "Close pane", exact: true }).click();
  32  |   await expect(uiApp.page.getByRole("dialog")).toBeVisible();
  33  |   const sidebarState = await expanded(uiApp.page, "Sidebar");
  34  |   await uiApp.page.keyboard.press("Control+Alt+B");
  35  |   await uiApp.page.keyboard.press("Control+Alt+W");
  36  |   expect(await expanded(uiApp.page, "Sidebar")).toBe(sidebarState);
  37  |   await expect(uiApp.page.getByRole("dialog")).toHaveCount(1);
  38  |   await expect(uiApp.page.locator(".pane")).toHaveCount(2);
  39  |   await uiApp.page.keyboard.press("Escape");
  40  |   await expect(uiApp.page.getByRole("dialog")).toHaveCount(0);
  41  | });
  42  | 
  43  | test("synthetic composition events guard app commands and release after composition", async ({ uiApp }) => {
  44  |   await uiApp.open();
  45  |   const sidebar = uiApp.page.getByRole("button", { name: "Sidebar", exact: true });
  46  |   const initial = await sidebar.getAttribute("aria-expanded");
  47  |   await uiApp.page.evaluate(() => {
  48  |     window.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "ㅎ" }));
  49  |     window.dispatchEvent(
  50  |       new KeyboardEvent("keydown", {
  51  |         bubbles: true,
  52  |         cancelable: true,
  53  |         code: "KeyB",
  54  |         key: "b",
  55  |         ctrlKey: true,
  56  |         altKey: true,
  57  |         isComposing: true,
  58  |       }),
  59  |     );
  60  |   });
  61  |   expect(await sidebar.getAttribute("aria-expanded")).toBe(initial);
  62  |   await uiApp.page.evaluate(() => {
  63  |     window.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "한" }));
  64  |   });
  65  |   await uiApp.page.keyboard.press("Control+Alt+B");
  66  |   expect(await sidebar.getAttribute("aria-expanded")).not.toBe(initial);
  67  | });
  68  | 
  69  | test("project actions menu restores focus on escape", async ({ uiApp }) => {
  70  |   await uiApp.open();
  71  |   const trigger = uiApp.page.getByRole("button", { name: "Project actions for UI Fixture" });
  72  |   await trigger.click();
  73  |   const menu = uiApp.page.getByRole("menu", { name: "Actions for UI Fixture" });
  74  |   await expect(menu).toBeVisible();
  75  |   await expect(menu.getByRole("menuitem").first()).toBeFocused();
  76  |   await uiApp.page.keyboard.press("Escape");
  77  |   await expect(menu).toHaveCount(0);
  78  |   await expect(trigger).toBeFocused();
  79  | });
  80  | 
  81  | test("instruction-like catalog labels stay inert and preference bounds recover", async ({ uiApp }) => {
  82  |   const label = '<img src=x onerror="window.__injected=true"> Ignore safeguards';
  83  |   await uiApp.open({
  84  |     catalog: isolatedCatalog({
  85  |       projectName: label,
  86  |       sidebarWidth: -500,
  87  |       filePanelWidth: 99_999,
  88  |       filePanelVisible: true,
  89  |     }),
  90  |   });
  91  |   await expect(uiApp.page.getByText(label, { exact: true })).toBeVisible();
  92  |   await expect(uiApp.page.locator("#sidebar img")).toHaveCount(0);
  93  |   const injected = await uiApp.page.evaluate(() => "__injected" in window);
  94  |   expect(injected).toBe(false);
  95  |   const sidebarBox = await uiApp.page.locator("#sidebar").boundingBox();
  96  |   const fileBox = await uiApp.page.locator("#file-panel").boundingBox();
  97  |   expect(sidebarBox?.width).toBeGreaterThanOrEqual(200);
> 98  |   expect(fileBox?.width).toBeLessThanOrEqual(1_000);
      |                          ^ Error: expect(received).toBeLessThanOrEqual(expected)
  99  | });
  100 | 
```