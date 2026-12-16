import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { join, dirname } from "node:path";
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
function progress(title: string, percent?: number, detail?: string) {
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
    case "scan":
      data = await refresh();
      break;
    case "manual": {
      const exe = await choose("Выберите установленную Яндекс Музыку");
      if (!exe) return;
      focus = dirname(exe);
      await remember(focus);
      data = await refresh();
      if (!clients.some((c) => c.dir === focus))
        message =
          "В указанной папке нет клиента. Для дистрибутива используйте раздел «Новая копия».";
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
            "\nПонадобится около 650 МБ свободного места.",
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
      message =
        "Копия готова. Откройте папку и запустите «Яндекс Музыка.exe». Настройки — Alt+M.";
      break;
    }
    case "apply": {
      if (!client?.action) throw Error("Выберите поддерживаемый клиент.");
      const restore = client.action === "restore";
      if (
        !(await confirm(
          restore ? "Восстановить оригинал?" : "Установить мод?",
          client.dir +
            "\nЗакройте Яндекс Музыку в трее. " +
            (restore
              ? "Будет возвращён архив из резервной копии."
              : "Оригинальный архив сохранится рядом с app.asar."),
        ))
      )
        return;
      await change(client.dir, client.action, progress);
      focus = client.dir;
      data = await refresh();
      message = restore
        ? "Оригинальный архив восстановлен."
        : "Мод установлен. Запустите клиент и нажмите Alt+M.";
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
      return await execute(op, index);
    } catch (e: any) {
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
