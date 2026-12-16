import { spawn } from "node:child_process";
import { join, basename } from "node:path";
import { readFile, lstat, open } from "node:fs/promises";
import { inspect, checkRuntime, type Client } from "./core";

type Log = (message: string) => void;
export async function diagnose(client: Client, log: Log) {
  const now = await inspect(client.dir, client.preferred);
  if (
    !now ||
    now.kind !== client.kind ||
    now.exe !== client.exe ||
    now.action !== client.action
  )
    throw Error("Состав папки изменился. Обновите список клиентов.");
  log(
    [now.kind, now.version, now.dir, now.exe || "EXE отсутствует"].join(" • "),
  );
  if (now.action === "repair") {
    log("Архив 0.2–0.5 изменён. Резервная копия оригинала проверена.");
    return "Обнаружена старая установка. Нажмите «Исправить», чтобы восстановить оригинал и собрать мод отдельно.";
  }
  if (now.player) {
    await checkRuntime(now.dir);
    log("Контрольные суммы Electron и архива совпали");
  }
  if (!now.exe || basename(now.exe) !== now.exe)
    throw Error(
      "В папке не найден EXE клиента. Укажите его через «Выбрать файл».",
    );
  const path = join(now.dir, now.exe);
  if (!(await lstat(path)).isFile()) throw Error("Ожидался файл приложения.");
  if (process.platform === "win32") {
    const fd = await open(path, "r");
    try {
      const header = Buffer.alloc(64);
      await fd.read(header, 0, 64, 0);
      const signature = Buffer.alloc(4);
      await fd.read(signature, 0, 4, header.readUInt32LE(60));
      if (
        header.toString("ascii", 0, 2) !== "MZ" ||
        signature.readUInt32LE(0) !== 0x4550
      )
        throw Error("Файл не является приложением Windows.");
    } finally {
      await fd.close();
    }
  }
  if (now.player) return "Файлы ProximityMusic проверены. Можно запускать.";
  if (now.action === "build")
    return "Архив оригинала проверен. Мод можно создать отдельно.";
  return "EXE найден. Это сторонняя копия, совместимость не проверена.";
}

export function exitMessage(code: number | null, signal: string | null) {
  const hex =
    code === null
      ? signal || "нет кода"
      : "0x" + (code >>> 0).toString(16).padStart(8, "0");
  const hint: Record<string, string> = {
    "0xc0000135": "Не найдена библиотека DLL.",
    "0xc000007b": "Неверный формат EXE или DLL.",
    "0xc0000005": "Ошибка доступа к памяти.",
    "0x00000000": "Возможно, клиент уже запущен. Проверьте трей.",
  };
  return (
    "Клиент завершился при запуске (" +
    hex +
    "). " +
    (hint[hex] || "Проверьте журнал и файлы клиента.")
  );
}
export function runProcess(
  path: string,
  cwd: string,
  log: Log,
  playerLog?: string,
  timeout = playerLog ? 20000 : 4500,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const child = spawn(path, [], {
      cwd,
      detached: true,
      shell: false,
      stdio: "ignore",
    });
    let done = false,
      reading = false;
    const finish = (message: string, error = false) => {
      if (done) return;
      done = true;
      clearInterval(timer);
      child.unref();
      if (error) reject(Error(message));
      else resolve(message);
    };
    const timer = setInterval(async () => {
      if (reading || done) return;
      if (Date.now() - start > timeout) {
        finish(
          playerLog
            ? "Процесс запущен, но за 20 секунд мод не подтвердил готовность. Откройте журнал."
            : "Процесс работает • PID " +
                child.pid +
                ". Готовность окна стороннего клиента не проверяется.",
          !!playerLog,
        );
        return;
      }
      if (!playerLog || !child.pid) return;
      reading = true;
      try {
        const entries = (await readFile(playerLog, "utf8"))
          .split("\n")
          .filter(
            (line) =>
              line.split(" ")[1] === String(child.pid) &&
              Date.parse(line.split(" ")[0]) >= start - 100,
          );
        if (entries.some((line) => line.endsWith(" MOD_READY")))
          finish("Окно открыто, интерфейс мода загружен. Настройки — Alt+M.");
      } catch {
        /* The player creates its log during startup. */
      } finally {
        reading = false;
      }
    }, 250);
    child.once("error", (err) =>
      finish("Не удалось запустить " + path + " • " + err.message, true),
    );
    child.once("spawn", () => log("Запуск • " + path + " • PID " + child.pid));
    child.once("exit", (code, signal) => {
      log(
        "PID " +
          child.pid +
          " • завершение " +
          (code ?? signal) +
          " через " +
          (Date.now() - start) +
          " мс",
      );
      finish(exitMessage(code, signal), true);
    });
  });
}
