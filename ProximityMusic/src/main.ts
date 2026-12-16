import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { diagnose, runProcess } from "./launch";
import {
  appendFileSync,
  readFileSync,
  renameSync,
  statSync,
  existsSync,
} from "node:fs";
import { join, dirname, basename } from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { scan, download, change, install, verified, type Client } from "./core";
let win: BrowserWindow,
  busy = false,
  controller: AbortController | undefined;
let parent = "",
  source = "",
  clients: Client[] = [],
  extra: string[] = [];
const stored = () => join(app.getPath("userData"), "locations.json");
const logFile = () => join(app.getPath("userData"), "launcher.log");
const playerLog = () =>
  join(app.getPath("appData"), "ProximityPlayer", "proximity-startup.log");
const recent: string[] = [];
function log(message: string) {
  const entry =
    new Date().toISOString() +
    "  " +
    message.replace(/[\r\n]+/g, " ").slice(0, 1200);
  recent.push(entry);
  if (recent.length > 150) recent.shift();
  try {
    const path = logFile();
    if (existsSync(path) && statSync(path).size > 512 * 1024)
      renameSync(path, path + ".old");
    appendFileSync(path, entry + "\n");
  } catch {
    /* Keep the in-memory log available if disk access fails. */
  }
}
function tail(path: string) {
  try {
    return readFileSync(path, "utf8").trim().split("\n").slice(-100).join("\n");
  } catch {
    return "";
  }
}
function progress(title: string, percent?: number, detail?: string) {
  if (percent === undefined || percent === 100)
    log(title + (detail ? " • " + detail : ""));
  if (!win.isDestroyed()) {
    win.webContents.send("status", { title, percent, detail });
    win.setProgressBar(percent == null ? 2 : percent / 100);
  }
}
async function remember(path: string) {
  extra = [path, ...extra.filter((v) => v !== path)].slice(0, 30);
  await writeFile(stored(), JSON.stringify(extra)).catch(() => {});
}
async function refresh() {
  progress("Ищем Яндекс Музыку");
  const data = await scan(extra);
  clients = data.clients;
  log("Клиентов найдено: " + clients.length);
  for (const c of clients)
    log([c.kind, c.dir, c.exe || "EXE не найден"].join(" • "));
  return data;
}
async function folder(title: string, defaultPath: string) {
  return (
    await dialog.showOpenDialog(win, {
      title,
      defaultPath,
      properties: ["openDirectory", "createDirectory"],
    })
  ).filePaths[0];
}
async function choose(title: string) {
  return (
    await dialog.showOpenDialog(win, {
      title,
      properties: ["openFile"],
      filters: [{ name: "Приложение Windows", extensions: ["exe"] }],
    })
  ).filePaths[0];
}
async function execute(op: string, index: number) {
  let message = "",
    data,
    focus = "";
  const client = clients[index];
  switch (op) {
    case "logs":
      return {
        journal: [
          logFile(),
          tail(logFile()) || recent.join("\n"),
          "ProximityPlayer",
          tail(playerLog()) || "Нет записей",
        ].join("\n"),
      };
    case "check":
    case "launch": {
      if (!client) throw Error("Выберите клиент.");
      focus = client.dir;
      progress("Проверяем файлы клиента");
      message = await diagnose(client, log);
      if (op === "check" || client.action === "repair") break;
      const path = join(client.dir, client.exe!);
      if (
        !client.player &&
        !(await confirm(
          "Запустить выбранный клиент?",
          path +
            "\nЗапускайте только знакомое приложение. Файлы этой сборки не меняются.",
        ))
      )
        return;
      progress(
        client.player
          ? "Ждём подтверждения от мода"
          : "Проверяем запуск процесса",
      );
      message = await runProcess(
        path,
        client.dir,
        log,
        client.player ? playerLog() : undefined,
      );
      break;
    }
    case "scan":
      focus = client?.dir || "";
      data = await refresh();
      break;
    case "manual": {
      const exe = await choose("Выберите установленную Яндекс Музыку");
      if (!exe) return;
      focus = dirname(exe);
      await remember(exe);
      data = await refresh();
      if (!clients.some((c) => c.dir === focus && c.exe === basename(exe)))
        message =
          "Выбранный EXE не распознан как клиент. Проверьте путь в списке. Дистрибутив можно открыть в разделе «Новая копия».";
      break;
    }
    case "target": {
      const dir = await folder(
        "В этой папке будет создана папка ProximityMusic",
        parent,
      );
      if (!dir) return;
      parent = dir;
      break;
    }
    case "source": {
      const path = await choose(
        "Откройте дистрибутив Яндекс Музыки 5.131.0 x64",
      );
      if (!path) return;
      progress("Проверяем SHA-512");
      if (!(await verified(path)))
        throw Error(
          "Файл не совпадает с оригинальным дистрибутивом Яндекса 5.131.0 x64.",
        );
      source = path;
      message = "Файл проверен. Выберите папку установки.";
      break;
    }
    case "download": {
      const dir = await folder(
        "Куда сохранить установщик Яндекс Музыки?",
        app.getPath("downloads"),
      );
      if (!dir) return;
      controller = new AbortController();
      source = await download(dir, progress, controller.signal);
      message = "Дистрибутив готов • SHA-512 проверена";
      break;
    }
    case "new": {
      if (!source || !parent) throw Error("Выберите дистрибутив и папку.");
      if (
        !(await confirm(
          "Создать отдельную копию с модом?",
          join(parent, "ProximityMusic") +
            "\nПонадобится около 950 МБ свободного места.",
        ))
      )
        return;
      focus = await install(
        source,
        parent,
        app.isPackaged
          ? join(process.resourcesPath, "7za.exe")
          : require("7zip-bin").path7za,
        progress,
      );
      await remember(focus);
      data = await refresh();
      message = "Мод готов. Нажмите «Запустить». Настройки — Alt+M.";
      break;
    }
    case "apply": {
      if (!client?.action) throw Error("Выберите поддерживаемый клиент.");
      const repair = client.action === "repair";
      if (
        !(await confirm(
          repair ? "Исправить установку 0.2–0.5?" : "Создать отдельный мод?",
          client.dir +
            "\nЗакройте Яндекс Музыку в трее. " +
            (repair
              ? "Из проверенной резервной копии вернём оригинальный app.asar. "
              : "") +
            "Мод установится в подпапку ProximityPlayer. Для него будет создан отдельный профиль.",
        ))
      )
        return;
      focus = await change(client.dir, client.action, progress);
      await remember(focus);
      data = await refresh();
      message =
        (repair ? "Оригинал восстановлен. " : "") +
        "Выбран новый мод. Нажмите «Запустить».";
      break;
    }
    case "open": {
      if (!client) return;
      const error = await shell.openPath(client.dir);
      if (error) throw Error(error);
      return;
    }
    default:
      throw Error("Неизвестная операция");
  }
  return {
    data,
    message,
    focus,
    source,
    target: parent ? join(parent, "ProximityMusic") : "",
  };
}
async function confirm(message: string, detail: string) {
  return (
    (
      await dialog.showMessageBox(win, {
        message,
        detail,
        buttons: ["Отмена", "Продолжить"],
        defaultId: 0,
        cancelId: 0,
      })
    ).response === 1
  );
}
app.whenReady().then(async () => {
  parent = app.getPath("documents");
  log(
    "Загрузчик " +
      app.getVersion() +
      " • " +
      process.platform +
      " " +
      process.arch,
  );
  try {
    const list = JSON.parse(await readFile(stored(), "utf8"));
    if (Array.isArray(list))
      extra = list.filter((x) => typeof x === "string").slice(0, 30);
  } catch {}
  win = new BrowserWindow({
    title: "ProximityMusic",
    width: 1040,
    height: 720,
    minWidth: 890,
    minHeight: 650,
    autoHideMenuBar: true,
    backgroundColor: "#090909",
    icon: join(__dirname, "../icon.png"),
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("close", (e) => {
    if (busy) {
      e.preventDefault();
      controller?.abort();
    }
  });
  ipcMain.on("cancel", () => controller?.abort());
  ipcMain.handle("run", async (_, op, index) => {
    if (busy) return;
    busy = true;
    try {
      const result = await execute(op, index);
      if (result && "message" in result && result.message) log(result.message);
      return result;
    } catch (e: any) {
      log("Ошибка • " + op + " • " + (e.code || e.name) + " • " + e.message);
      const friendly: Record<string, string> = {
        ENOENT: "Файл или папка не найдены. Повторите поиск.",
        EBUSY: "Закройте Яндекс Музыку в трее и повторите.",
        EPERM: "Нет доступа. Закройте клиент или смените папку.",
        EACCES: "Нет прав записи в папку.",
        ENOSPC: "На диске не хватает места.",
        AbortError: "Загрузка отменена.",
        TimeoutError: "Истекло время ожидания. Повторите загрузку.",
      };
      return {
        error:
          friendly[e.code] ||
          friendly[e.name] ||
          (e.message === "fetch failed"
            ? "Нет соединения с сервером Яндекса. Проверьте сеть."
            : e.message),
      };
    } finally {
      controller = undefined;
      busy = false;
      win.setProgressBar(-1);
    }
  });
  await win.loadFile(join(__dirname, "../installer/index.html"));
});
app.on("window-all-closed", () => app.quit());
