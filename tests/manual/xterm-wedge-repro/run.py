from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page()
    # Load the page at its subpath: index.html references /node_modules/... with
    # absolute paths, so the http.server MUST be rooted at the repo (see README).
    pg.goto(
        "http://localhost:42799/tests/manual/xterm-wedge-repro/index.html",
        wait_until="load",
    )
    for trig in ("csi","osc","dcs"):
        r = pg.evaluate("(t) => window.__run(t)", trig)
        print(f"{trig}: wedged={r['wedged']} recovered={r['recovered']} errs={r['errs']}")
    b.close()
