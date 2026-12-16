// Startup diagnostics for the independent player. No account data or URLs.
const { app } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const log = path.join(app.getPath("userData"), "proximity-startup.log");
function record(event) {
  try {
    fs.mkdirSync(path.dirname(log), { recursive: true });
    if (fs.existsSync(log) && fs.statSync(log).size > 262144)
      fs.renameSync(log, log + ".old");
    fs.appendFileSync(
      log,
      new Date().toISOString() + " " + process.pid + " " + event + "\n",
    );
  } catch {}
}
record("START");
process.on("uncaughtExceptionMonitor", (error) =>
  record("ERROR " + (error.code || error.name)),
);
app.on("render-process-gone", (_, __, details) =>
  record("RENDERER_EXIT " + details.reason + " " + details.exitCode),
);
app.on("browser-window-created", (_, win) => {
  record("WINDOW");
  const wc = win.webContents;
  wc.on("did-fail-load", (_, code, description, _url, main) => {
    if (main) record("LOAD_ERROR " + code + " " + description);
  });
  wc.on("did-finish-load", async () => {
    if (!wc.getURL().startsWith("music-application://desktop/")) return;
    try {
      const ready = await wc.executeJavaScript(
        "Boolean(document.getElementById('pm-settings') && document.getElementById('pm-launch'))",
      );
      record(ready ? "MOD_READY" : "PAGE_WITHOUT_MOD");
    } catch {
      record("UI_CHECK_FAILED");
    }
  });
});
app.on("quit", (_, code) => record("EXIT " + code));
require("./index.js");
