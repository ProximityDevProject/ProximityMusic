// Playwright smoke test. No network or interactive file picker required.
const { _electron } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pm-window-"));
  const packaged = process.env.PM_PACKAGED;
  const app = await _electron.launch({
    executablePath: packaged || require("electron"),
    args: [`--user-data-dir=${root}`, ...(packaged ? [] : [process.cwd()])],
  });
  try {
    const w = await app.firstWindow();
    w.setDefaultTimeout(10000);
    await w.click("#fresh");
    await app.evaluate(({ dialog }, dir) => {
      global.calls = 0;
      dialog.showOpenDialog = async () => ({ filePaths: [dir] });
      global.fetch = async (url, options) => {
        global.calls++;
        return new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new Uint8Array(1103626));
              options.signal.addEventListener("abort", () =>
                c.error(options.signal.reason),
              );
            },
          }),
        );
      };
    }, root);
    await w.click("#existing");
    await w.click("[data-op=scan]");
    await w.click("#fresh");
    assert.equal(await app.evaluate(() => global.calls), 0);
    if (process.env.PM_SHOT) await w.screenshot({ path: process.env.PM_SHOT });
    await w.click("[data-op=download]");
    await w.waitForFunction(
      () => document.querySelector("#percent").textContent === "1%",
    );
    assert.equal(await app.evaluate(() => global.calls), 1);
    await w.click("#cancel");
    await w.waitForFunction(
      () => document.querySelector("#title").textContent === "Отменено",
    );
    await w.click("#log");
    await w.locator("dialog[open]").waitFor();
    assert.match(await w.locator("pre").innerText(), /Скачиваем Яндекс Музыку/);
    assert.equal(
      (await fs.readdir(root)).some((x) => x.endsWith(".part")),
      false,
    );
    if (process.platform === "linux") {
      await w.click("#close");
      const dir = path.join(root, "INST", "YandexMusicMod");
      await fs.mkdir(dir, { recursive: true });
      const exe = path.join(dir, "Яндекс Музыка.exe");
      await fs.writeFile(exe, "#!/bin/sh\nexit 23\n", { mode: 0o700 });
      await app.evaluate(({ dialog }, exe) => {
        dialog.showOpenDialog = async () => ({ filePaths: [exe] });
        dialog.showMessageBox = async () => ({ response: 1 });
      }, exe);
      await w.click("#existing");
      await w.click("[data-op=manual]");
      await w.locator(".client.active").filter({ hasText: dir }).waitFor();
      await w.click("#launch");
      await w.waitForFunction(() =>
        document.querySelector("#detail").innerText.includes("0x00000017"),
      );
      await w.click("#log");
      await w.locator("dialog[open]").waitFor();
      assert.match(await w.locator("pre").innerText(), /0x00000017/);
      assert.match(
        await fs.readFile(path.join(root, "launcher.log"), "utf8"),
        /завершение 23/,
      );
      console.log("External client selection, immediate exit and journal OK");
    }
    console.log(
      "Scan offline, explicit download, 1% progress, cancellation, log and cleanup OK",
    );
  } finally {
    await app.close();
    await fs.rm(root, { recursive: true, force: true });
  }
})();
