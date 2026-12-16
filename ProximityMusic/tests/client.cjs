// Run from ProximityMusic after installing into a disposable copy of app.asar.
// Requires playwright, Chromium and asar. All requests stay inside this test.
const { chromium } = require("playwright");
const asar = require("asar");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const file = process.argv[2];
const list = asar.listPackage(file);
const pages = list.filter((p) => p.startsWith("/app/") && p.endsWith(".html"));
assert.equal(pages.length, 83);
for (const p of list.filter(
  (x) => pages.includes(x) || x.startsWith("/app/proximity/"),
)) {
  const name = p.slice(1),
    content = asar.extractFile(file, name);
  assert.equal(
    asar.statFile(file, name).integrity.hash,
    crypto.createHash("sha256").update(content).digest("hex"),
  );
  if (p.endsWith(".html"))
    assert.equal(
      content.toString().split("/proximity/settings.js").length,
      ["/app/oauth.html", "/app/webview.html"].includes(p) ? 1 : 2,
    );
}
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    const page = await browser.newPage();
    await page.route("**/*", (route) => {
      const path = new URL(route.request().url()).pathname;
      const name = "app" + path;
      if (
        !list.includes("/" + name) ||
        (!/\.(css|html|png)$/.test(path) && path != "/proximity/settings.js")
      )
        return route.abort();
      return route.fulfill({
        body: asar.extractFile(file, name),
        contentType: {
          html: "text/html",
          css: "text/css",
          js: "application/javascript",
          png: "image/png",
        }[path.split(".").pop()],
      });
    });
    await page.goto("https://client.test/index.html", {
      waitUntil: "domcontentloaded",
    });
    page.setDefaultTimeout(3000);
    await page.click("#pm-launch");
    assert.equal(await page.locator("#pm-settings").isVisible(), true);
    assert.equal(
      await page.evaluate(() =>
        getComputedStyle(document.body)
          .getPropertyValue("--ym-controls-color-primary-default-enabled")
          .trim(),
      ),
      "#fff",
    );
    await page.selectOption("[name=font]", "Verdana");
    assert.equal(
      await page
        .locator("html")
        .evaluate((el) => el.style.getPropertyValue("--pm-font")),
      "Verdana",
    );
    await page.click("[name=mono]");
    await page.click("[name=hide]");
    await page.click("#pm-settings footer button:last-child");
    await page.reload({ waitUntil: "domcontentloaded" });
    assert.equal(
      await page.locator("html").getAttribute("data-pm-mono"),
      "true",
    );
    assert.equal(await page.locator("#pm-launch").isVisible(), false);
    await page.keyboard.press("Alt+m");
    await page.click("#pm-settings footer button:first-child");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#pm-launch").isVisible(), true);
    console.log(
      "83 pages, integrity, palette, dialog, persistence, shortcut and reset OK",
    );
  } finally {
    await browser.close();
  }
})();
