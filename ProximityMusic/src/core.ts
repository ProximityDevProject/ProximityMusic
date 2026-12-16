// Adapted from Yandex-Music-Mod/src/patcher/{api,patcher}.ts (MIT).
import { join, dirname, basename } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile as asset } from "node:fs/promises";
import * as asar from "asar";
const fs: typeof import("fs") = process.versions.electron
  ? require("original-fs")
  : require("fs");
const f = fs.promises;
export const file = "Yandex_Music_x64_5.131.0.exe";
const size = 110362600;
const sha =
  "4ff723a28daf982280ae78e51c38efd1f78beb27c53bb3a6b40f702df8dadd2c1c3833e266733aa57838465f0cd15a22cb9099de3dcb50f511cae6e77586ff81";
const original =
  "6cda331fc72790245a7e93b31266cd03eb29fdd067b5e4e0738abe44c87349c7";
const legacy =
  "7fb01876d54b85da3df3f4c580dd4cbc5312211abc2b62d87e0773bdfd665c5b";
const backup = "app.asar.proximity-5.131.0.bak";
export type Report = (title: string, percent?: number, detail?: string) => void;
export type Client = {
  dir: string;
  kind: string;
  version: string;
  action: "patch" | "restore" | null;
};
export function archive(dir: string) {
  return join(dir, "resources", "app.asar");
}
async function hash(path: string, algorithm = "sha256") {
  const h = createHash(algorithm);
  for await (const part of fs.createReadStream(path)) h.update(part);
  return h.digest("hex");
}
export async function verified(path: string) {
  return (
    (await f.lstat(path).catch(() => null))?.size === size &&
    (await hash(path, "sha512")) === sha
  );
}
export async function download(
  folder: string,
  report: Report,
  signal: AbortSignal,
) {
  const target = join(folder, file);
  if (fs.existsSync(target)) {
    report("Проверяем сохранённый дистрибутив");
    if (await verified(target)) return target;
    throw Error(
      "В папке уже есть другой файл с таким именем. Выберите другую папку.",
    );
  }
  const tmp = target + "." + randomUUID() + ".part";
  try {
    report("Подключаемся к серверу Яндекса");
    const res = await fetch(
      "https://music-desktop-application.s3.yandex.net/stable/" + file,
      {
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(600000)]),
      },
    );
    if (!res.ok || !res.body)
      throw Error("Сервер Яндекса вернул HTTP " + res.status);
    const out = await f.open(tmp, "wx");
    let n = 0,
      last = -1;
    try {
      for await (const chunk of res.body) {
        n += chunk.length;
        if (n > size) throw Error("Размер дистрибутива не совпадает");
        await out.writeFile(chunk);
        const percent = Math.floor((n * 100) / size);
        if (percent !== last) {
          last = percent;
          report(
            "Скачиваем Яндекс Музыку",
            percent,
            (n / 1e6).toFixed(1) + " из 110,4 МБ",
          );
        }
      }
    } finally {
      await out.close();
    }
    report("Проверяем SHA-512");
    if (!(await verified(tmp)))
      throw Error("Проверка дистрибутива не пройдена. Повторите загрузку.");
    signal.throwIfAborted();
    await f.copyFile(tmp, target, fs.constants.COPYFILE_EXCL);
    return target;
  } finally {
    await f.rm(tmp, { force: true });
  }
}
const dirs = async (p: string) =>
  (await f.readdir(p, { withFileTypes: true }).catch(() => [])).filter((x) =>
    x.isDirectory(),
  );
const music = /yandex.*music|яндекс.*музык|proximitymusic/i;
async function registry() {
  const paths: string[] = [];
  if (process.platform === "win32") {
    const command = String.raw`[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object DisplayName -match 'Yandex.*Music|Яндекс.*Музык|ProximityMusic' | ForEach-Object { $_.InstallLocation; $_.DisplayIcon; $_.UninstallString }`;
    const exe = join(
      process.env.SystemRoot!,
      "System32/WindowsPowerShell/v1.0/powershell.exe",
    );
    const result = await promisify(execFile)(
      exe,
      ["-NoProfile", "-NonInteractive", "-Command", command],
      { windowsHide: true, timeout: 6000 },
    ).catch(() => null);
    for (const line of result?.stdout.split(/\r?\n/) || []) {
      const p = line
        .trim()
        .replace(/^"/, "")
        .split(/"|,\d+$/)[0];
      if (/^[A-Z]:\\/i.test(p)) paths.push(/\.exe$/i.test(p) ? dirname(p) : p);
    }
  }
  return paths;
}
export async function inspect(dir: string): Promise<Client | null> {
  const path = archive(dir),
    pkg = join(dir, "resources/app/package.json");
  if (!fs.existsSync(path) && !fs.existsSync(pkg)) return null;
  const c: Client = {
    dir,
    kind: "Неизвестная сборка",
    version: "",
    action: null,
  };
  try {
    const packed = fs.existsSync(path);
    if (packed && !(await f.lstat(path)).isFile()) return c;
    const digest = packed ? await hash(path) : "";
    const bak = join(dirname(path), backup);
    const ok = fs.existsSync(bak) && (await hash(bak)) === original;
    if (digest === original) {
      const conflict = fs.existsSync(bak) && !ok;
      return {
        ...c,
        version: "5.131.0",
        kind: conflict ? "Повреждена резервная копия" : "Яндекс Музыка",
        action: conflict ? null : "patch",
      };
    }
    if (
      digest === legacy ||
      (digest ===
        (await f
          .readFile(path + ".proximity.sha256", "utf8")
          .catch(() => "")) &&
        packed)
    ) {
      return {
        ...c,
        version: "5.131.0",
        kind: ok ? "ProximityMusic" : "ProximityMusic • нет копии",
        action: ok ? "restore" : null,
      };
    }
    asar.uncache(path);
    const meta = JSON.parse(
      packed
        ? asar.extractFile(path, "package.json").toString()
        : await f.readFile(pkg, "utf8"),
    );
    c.version = String(meta.version || "").slice(0, 20);
    if (
      meta.name === "YandexMusicMod" ||
      [meta.meta?.APP_ID, meta.build?.appId].includes(
        "ru.yandex.desktop.music.mod",
      ) ||
      (packed
        ? asar.listPackage(path).some((p) => p.includes("yandexMusicMod"))
        : fs.existsSync(join(dirname(pkg), "app/yandexMusicMod")))
    )
      c.kind = "Yandex Music Mod";
    else if (meta.name === "YandexMusic") c.kind = "Несовместимая сборка";
  } catch {
    c.kind = "Не удалось прочитать клиент";
  }
  return c;
}
export async function scan(extra: string[] = [], env = process.env) {
  const roots = new Set([...extra, ...(await registry())]),
    profiles: string[] = [];
  for (const key of [
    "LOCALAPPDATA",
    "APPDATA",
    "ProgramFiles",
    "ProgramFiles(x86)",
    "ProgramW6432",
  ]) {
    const root = env[key];
    if (!root) continue;
    for (const base of [
      root,
      join(root, "Programs"),
      join(root, "Programs/Yandex"),
      join(root, "Yandex"),
    ]) {
      for (const d of await dirs(base))
        if (music.test(d.name)) {
          const p = join(base, d.name);
          roots.add(p);
          if (
            base === root &&
            ((key === "APPDATA" && /^yandexmusic(mod)?$/i.test(d.name)) ||
              (key === "LOCALAPPDATA" &&
                /^yandexmusic(mod)?-updater$/i.test(d.name)))
          )
            profiles.push(p);
        }
    }
  }
  const clients: Client[] = [],
    seen = new Set<string>();
  async function walk(p: string, level: number) {
    const key = (await f.realpath(p).catch(() => p)).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const c = await inspect(p);
    if (c) clients.push(c);
    if (level < 3)
      for (const d of await dirs(p))
        if (
          music.test(d.name) ||
          /^(pending|app|application|client|current|programs|install|unpacked|win-unpacked|app-.+|[\d.]+)$/i.test(
            d.name,
          )
        )
          await walk(join(p, d.name), level + 1);
  }
  for (const p of roots) await walk(p, 0);
  return {
    clients: clients.sort((a, b) => Number(!!b.action) - Number(!!a.action)),
    profiles,
  };
}

// Keep all work on the same volume. Only publish verified output.
export async function change(
  dir: string,
  action: "patch" | "restore",
  report: Report,
) {
  const path = archive(dir),
    base = dirname(path),
    bak = join(base, backup);
  report("Проверяем клиент и резервную копию");
  const before = await hash(path);
  if ((await inspect(dir))?.action !== action)
    throw Error("Состояние клиента изменилось. Повторите поиск.");
  const work = await f.mkdtemp(join(base, ".pm-"));
  const output = join(work, "result.bin");
  try {
    if (action === "restore") {
      report("Восстанавливаем оригинал");
      await f.copyFile(bak, output);
      if ((await hash(output)) !== original)
        throw Error("Резервная копия повреждена");
    } else {
      report("Создаём резервную копию");
      if (!fs.existsSync(bak))
        await f.copyFile(path, bak, fs.constants.COPYFILE_EXCL);
      if ((await hash(bak)) !== original)
        throw Error("Не удалось проверить резервную копию");
      report("Распаковываем интерфейс");
      const source = join(work, "source");
      asar.uncache(bak);
      asar.extractAll(bak, source);
      const app = join(source, "app"),
        mod = join(app, "proximity");
      await f.mkdir(mod);
      for (const name of ["ui/theme.css", "ui/settings.js", "icon.png"]) {
        await f.writeFile(
          join(mod, basename(name)),
          await asset(join(__dirname, "..", name)),
        );
      }
      const pages = (await f.readdir(app, { recursive: true })).filter(
        (p) =>
          p.endsWith(".html") &&
          !["webview.html", "oauth.html"].includes(basename(p)),
      );
      if (pages.length !== 81)
        throw Error("Структура Яндекс Музыки изменилась");
      for (const [i, page] of pages.entries()) {
        const p = join(app, page),
          html = await f.readFile(p, "utf8");
        if (!html.includes("</head>"))
          throw Error("Не удалось обновить " + page);
        await f.writeFile(
          p,
          html.replace(
            "</head>",
            '<link rel="stylesheet" href="/proximity/theme.css"><script defer src="/proximity/settings.js"></script></head>',
          ),
        );
        report(
          "Встраиваем интерфейс",
          Math.round((100 * (i + 1)) / pages.length),
          [i + 1, "из", pages.length, "страниц"].join(" "),
        );
      }
      report("Собираем архив клиента");
      // Avoid glob expansion in Windows folder names containing brackets.
      const files = (await f.readdir(source, { recursive: true }))
        .sort()
        .map((p) => join(source, p));
      await asar.createPackageFromFiles(source, output, files);
      for (const page of pages)
        if (
          !asar
            .extractFile(output, join("app", page))
            .includes("/proximity/settings.js")
        )
          throw Error("Ошибка проверки " + page);
      asar.uncache(output);
      const receipt = join(work, "hash");
      await f.writeFile(receipt, await hash(output));
      await f.rename(receipt, path + ".proximity.sha256");
    }
    report("Сохраняем изменения");
    if ((await hash(path)) !== before)
      throw Error("Клиент обновился. Повторите поиск.");
    await f.rename(output, path);
    asar.uncache(path);
  } finally {
    await f.rm(work, { recursive: true, force: true });
  }
}
export async function install(
  source: string,
  parent: string,
  seven: string,
  report: Report,
) {
  const target = join(parent, "ProximityMusic");
  const space = await f.statfs(parent);
  if (space.bavail * space.bsize < 650000000)
    throw Error("Для установки требуется 650 МБ свободного места.");
  if (fs.existsSync(target))
    throw Error("Папка ProximityMusic уже существует. Выберите другую папку.");
  report("Проверяем дистрибутив Яндекса");
  if (!(await verified(source)))
    throw Error("Нужен оригинальный установщик 5.131.0 x64. Проверьте файл.");
  const work = await f.mkdtemp(join(parent, ".proximity-"));
  try {
    report("Распаковываем Яндекс Музыку");
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        seven,
        ["x", "-y", "-bsp1", "-bso0", "-o" + work, source],
        { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
      );
      child.stdout.on("data", (data) => {
        const matches = [...String(data).matchAll(/(\d{1,3})%/g)];
        if (matches.length)
          report("Распаковываем Яндекс Музыку", Number(matches.at(-1)![1]));
      });
      child.on("error", reject);
      child.on("close", (code) =>
        code === 0 || code === 1
          ? resolve()
          : reject(Error("Ошибка распаковки • " + code)),
      );
    });
    if (
      !fs.existsSync(join(work, "Яндекс Музыка.exe")) ||
      (await hash(archive(work))) !== original
    )
      throw Error("Неполная распаковка клиента");
    await change(work, "patch", report);
    await f.rename(work, target);
    return target;
  } finally {
    await f.rm(work, { recursive: true, force: true });
  }
}
