// Adapted from Yandex-Music-Mod/src/patcher/{api,patcher}.ts (MIT).
import { join, dirname, basename } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile as asset } from "node:fs/promises";
import runtimeFiles from "./runtime.json";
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
  action: "build" | "repair" | null;
  exe?: string;
  preferred?: string;
  player?: boolean;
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
const playerExe = "ProximityPlayer.exe";
export const knownRoots = [
  String.raw`D:\INST\ProximityMusic(Yandex)\ProximityMusic`,
  String.raw`D:\INST\YandexMusicMod`,
];
const executable =
  /^(?:Яндекс[ _-]*Музыка|Yandex[ _-]*Music)(?:[ _-]*(?:mod|мод))?\.exe$/i;
export async function inspect(
  dir: string,
  preferred?: string,
): Promise<Client | null> {
  const files = await f.readdir(dir, { withFileTypes: true }).catch(() => []);
  const names = files.filter((x) => x.isFile()).map((x) => x.name);
  const isPlayer = names.includes(playerExe);
  const candidates = names.filter((name) => executable.test(name));
  const other = names.filter(
    (n) =>
      /\.exe$/i.test(n) &&
      !/unins|update|install|setup|crash|helper|elevate|notification|удал/i.test(
        n,
      ),
  );
  const fallback =
    basename(dir).toLowerCase() === "yandexmusicmod" && other.length === 1
      ? other[0]
      : undefined;
  const c = await identify(dir);
  const external =
    basename(dir).toLowerCase() === "yandexmusicmod" ||
    c?.kind === "Yandex Music Mod";
  const chosen =
    preferred &&
    other.includes(preferred) &&
    (external || candidates.includes(preferred))
      ? preferred
      : undefined;
  const exe = isPlayer
    ? playerExe
    : chosen ||
      candidates.find((n) => /mod|мод/i.test(n)) ||
      candidates[0] ||
      fallback;
  if (!c) {
    if (!exe) return null;
    return {
      dir,
      exe,
      preferred: chosen,
      kind:
        basename(dir).toLowerCase() === "yandexmusicmod"
          ? "Yandex Music Mod • только EXE"
          : "Только EXE • проверьте папку",
      version: "",
      action: null,
    };
  }
  if (isPlayer) {
    if (c.player) return { ...c, exe };
    return { ...c, kind: "Повреждённая копия ProximityMusic", action: null };
  }
  if (c.player) return { ...c, kind: "ProximityMusic • нет EXE", action: null };
  return { ...c, exe, preferred: chosen };
}
async function identify(dir: string): Promise<Client | null> {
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
      if (fs.existsSync(join(dir, "ProximityPlayer", "proximity-client.json")))
        return { ...c, version: "5.131.0", kind: "Яндекс Музыка • оригинал" };
      const conflict = fs.existsSync(bak) && !ok;
      return {
        ...c,
        version: "5.131.0",
        kind: conflict ? "Повреждена резервная копия" : "Яндекс Музыка",
        action: conflict ? null : "build",
      };
    }
    const receipt =
      packed &&
      digest ===
        (await f.readFile(path + ".proximity.sha256", "utf8").catch(() => ""));
    if (receipt && fs.existsSync(join(dir, "proximity-client.json"))) {
      const identity = JSON.parse(
        await f.readFile(join(dir, "proximity-client.json"), "utf8"),
      );
      if (identity.name === "ProximityPlayer" && identity.archive === digest)
        return {
          ...c,
          kind: "ProximityMusic",
          player: true,
          version: "5.131.0",
          action: null,
        };
    }
    if (digest === legacy || receipt) {
      return {
        ...c,
        version: "5.131.0",
        kind: ok
          ? "ProximityMusic • нужна миграция"
          : "ProximityMusic • нет копии",
        action: ok ? "repair" : null,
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
  // Earlier versions stored directories. A manual selection now also remembers
  // the exact executable when several clients share a folder.
  const preferred = new Map<string, string>();
  const locations = extra.map((path) => {
    if (!/\.exe$/i.test(path)) return path;
    const dir = dirname(path);
    if (!preferred.has(dir)) preferred.set(dir, basename(path));
    return dir;
  });
  const roots = new Set([
      ...locations,
      ...(process.platform === "win32" ? knownRoots : []),
      ...(await registry()),
    ]),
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
    const c = await inspect(p, preferred.get(p));
    if (c) clients.push(c);
    if (level < 3)
      for (const d of await dirs(p))
        if (
          d.name === "ProximityPlayer" ||
          music.test(d.name) ||
          /^(pending|app|application|client|current|programs|install|unpacked|win-unpacked|app-.+|[\d.]+)$/i.test(
            d.name,
          )
        )
          await walk(join(p, d.name), level + 1);
  }
  for (const p of roots) await walk(p, 0);
  return {
    clients: clients.sort(
      (a, b) =>
        Number(!!b.player) - Number(!!a.player) ||
        Number(!!b.action) - Number(!!a.action),
    ),
    profiles,
  };
}

// The vendor EXE expects its own original archive. Build the mod as an
// independent Electron application, never place a modified archive beside it.
export async function checkRuntime(dir: string) {
  for (const [name, digest] of Object.entries(runtimeFiles)) {
    const path = join(dir, name === "electron.exe" ? playerExe : name);
    if (!fs.existsSync(path) || (await hash(path)) !== digest)
      throw Error("Отсутствует или повреждён файл " + basename(path));
  }
}
async function copyRuntime(exe: string, dir: string, report: Report) {
  const from = dirname(exe);
  await f.mkdir(join(dir, "locales"), { recursive: true });
  let n = 0;
  const names = Object.keys(runtimeFiles);
  for (const name of names) {
    const main = name === "electron.exe";
    await f.copyFile(
      main ? exe : join(from, name),
      join(dir, main ? playerExe : name),
    );
    report("Копируем Electron 38.2.2", Math.round((100 * ++n) / names.length));
  }
  for (const name of ["LICENSES.chromium.html", "LICENSE.electron.txt"]) {
    const src = join(from, name);
    await f.copyFile(
      fs.existsSync(src) ? src : join(from, "LICENSE"),
      join(dir, name),
    );
  }
  report("Проверяем файлы Electron");
  await checkRuntime(dir);
}
export async function change(
  dir: string,
  action: "build" | "repair",
  report: Report,
  runtime = process.execPath,
) {
  const c = await inspect(dir);
  if (c?.action !== action)
    throw Error("Состояние клиента изменилось. Повторите поиск.");
  const path = archive(dir),
    bak = join(dirname(path), backup);
  const target = join(dir, "ProximityPlayer");
  const before = await hash(path);
  if (fs.existsSync(target))
    throw Error(
      "Папка ProximityPlayer уже существует. Выберите готовый мод в списке или переместите эту папку.",
    );
  const space = await f.statfs(dir);
  if (space.bavail * space.bsize < 700000000)
    throw Error("Для создания мода нужно 700 МБ свободного места.");
  const work = await f.mkdtemp(join(dir, ".pm-"));
  try {
    const result = join(work, "result");
    await buildClient(
      action === "repair" ? bak : path,
      result,
      work,
      runtime,
      report,
    );
    if ((await hash(path)) !== before)
      throw Error("Клиент изменился. Повторите поиск.");
    if (action === "repair") {
      report("Возвращаем оригинальный архив Яндекс Музыки");
      const copy = join(work, "original.bin");
      await f.copyFile(bak, copy);
      if ((await hash(copy)) !== original)
        throw Error("Резервная копия повреждена");
      if ((await hash(path)) !== before)
        throw Error("Клиент изменился. Повторите поиск.");
      await f.rename(copy, path);
      asar.uncache(path);
    }
    await f.rename(result, target);
    return target;
  } finally {
    await f.rm(work, { recursive: true, force: true });
  }
}
async function buildClient(
  input: string,
  result: string,
  work: string,
  runtime: string,
  report: Report,
) {
  const output = archive(result);
  await f.mkdir(dirname(output), { recursive: true });
  const bak = join(work, "verified.bin");
  await f.copyFile(input, bak);
  if ((await hash(bak)) !== original)
    throw Error("Требуется исходный архив версии 5.131.0");
  await copyRuntime(runtime, result, report);
  const assets = join(dirname(input), "assets");
  if (!fs.existsSync(join(assets, "icon.ico")))
    throw Error("Нет ресурсов клиента. Создайте новую копию из дистрибутива.");
  await f.cp(assets, join(dirname(output), "assets"), {
    recursive: true,
    filter: (p) => !fs.lstatSync(p).isSymbolicLink(),
  });
  await f.writeFile(
    join(dirname(output), "assets/icon.ico"),
    await asset(join(__dirname, "../icon.ico")),
  );
  report("Распаковываем интерфейс");
  const source = join(work, "source");
  asar.uncache(bak);
  asar.extractAll(bak, source);
  const pkg = join(source, "package.json");
  const meta = JSON.parse(await f.readFile(pkg, "utf8"));
  if (meta.main !== "./index.js" || meta.name !== "YandexMusic")
    throw Error("Неизвестная точка входа клиента");
  await f.writeFile(
    pkg,
    JSON.stringify({
      ...meta,
      name: "ProximityPlayer",
      productName: "ProximityPlayer",
      main: "./startup.cjs",
    }),
  );
  await f.writeFile(
    join(source, "startup.cjs"),
    await asset(join(__dirname, "../ui/startup.cjs")),
  );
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
  if (pages.length !== 81) throw Error("Структура Яндекс Музыки изменилась");
  for (const [i, page] of pages.entries()) {
    const p = join(app, page),
      html = await f.readFile(p, "utf8");
    if (!html.includes("</head>")) throw Error("Не удалось обновить " + page);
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
  const digest = await hash(output);
  await f.writeFile(output + ".proximity.sha256", digest);
  await f.writeFile(
    join(result, "proximity-client.json"),
    JSON.stringify({
      name: "ProximityPlayer",
      archive: digest,
      version: "0.6.0",
    }),
  );
}
export async function install(
  source: string,
  parent: string,
  seven: string,
  report: Report,
  runtime = process.execPath,
) {
  const target = join(parent, "ProximityMusic");
  const space = await f.statfs(parent);
  if (space.bavail * space.bsize < 950000000)
    throw Error("Для установки требуется 950 МБ свободного места.");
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
    const result = join(work, "result");
    await buildClient(archive(work), result, work, runtime, report);
    await f.rename(result, target);
    return target;
  } finally {
    await f.rm(work, { recursive: true, force: true });
  }
}
