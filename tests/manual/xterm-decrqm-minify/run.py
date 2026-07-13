# Run from the REPO ROOT: python3 -m http.server 42799 ; then python3 this
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page()
    pg.goto("http://localhost:42799/tests/manual/xterm-decrqm-minify/bypass.html", wait_until="load")
    builtin = pg.evaluate("() => window.__bypass(false)")
    ours = pg.evaluate("() => window.__bypass(true)")
    print("xterm built-in reply to ?25$p:", repr(builtin))
    print("with our bypass installed   :", repr(ours))
    print("BYPASS WORKS:", ours.endswith(";0$y") and builtin != ours)
    b.close()
