const { test } = require("node:test");
const assert = require("node:assert/strict");
const f = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const {
  scan,
  download,
  verified,
  file,
  change,
  inspect,
  archive,
  install,
} = require("../dist/core.cjs");
async function temp(t) {
  const dir = await f.mkdtemp(join(tmpdir(), "proximity test-"));
  t.after(() => f.rm(dir, { recursive: true, force: true }));
  return dir;
}
test("Профили, кэш и мод не запускают загрузку", async (t) => {
  const root = await temp(t);
  const env = {
    APPDATA: join(root, "Roaming"),
    LOCALAPPDATA: join(root, "Local"),
  };
  const paths = [
    "Roaming/YandexMusic",
    "Roaming/YandexMusicMod",
    "Local/yandexmusic-updater",
    "Local/yandexmusicmod-updater",
  ];
  for (const p of paths) await f.mkdir(join(root, p), { recursive: true });
  const folder = join(root, paths[1], "app-5.0/resources/app");
  await f.mkdir(folder, { recursive: true });
  await f.writeFile(
    join(folder, "package.json"),
    JSON.stringify({ name: "YandexMusicMod" }),
  );
  t.mock.method(global, "fetch", async () => {
    throw Error("unexpected network");
  });
  const { clients, profiles } = await scan([], env);
  assert.equal(profiles.length, 4);
  assert.ok(clients.some((c) => c.kind === "Yandex Music Mod" && !c.action));
  assert.equal(fetch.mock.callCount(), 0);
});
test("Чужой файл сохраняется при конфликте имён", async (t) => {
  const path = await temp(t);
  await f.writeFile(join(path, file), "old");
  await assert.rejects(
    download(path, () => {}, new AbortController().signal),
    /другой файл/,
  );
  assert.equal(await f.readFile(join(path, file), "utf8"), "old");
});
test("Неполная загрузка удаляется, прогресс передаётся", async (t) => {
  const path = await temp(t);
  t.mock.method(global, "fetch", async () => new Response("short"));
  const events = [];
  await assert.rejects(
    download(
      path,
      (message, p) => events.push(p),
      new AbortController().signal,
    ),
    /Проверка/,
  );
  assert.ok(events.includes(0));
  assert.deepEqual(await f.readdir(path), []);
});
test("Отмена загрузки", async (t) => {
  const dir = await temp(t),
    controller = new AbortController();
  t.mock.method(global, "fetch", async (_, opts) => {
    controller.abort();
    opts.signal.throwIfAborted();
  });
  await assert.rejects(
    download(dir, () => {}, controller.signal),
    { name: "AbortError" },
  );
  assert.deepEqual(await f.readdir(dir), []);
});
test("Существующая папка не перезаписывается", async (t) => {
  const dir = await temp(t);
  await f.mkdir(join(dir, "ProximityMusic"));
  await assert.rejects(
    install("", dir, "", () => {}),
    /существует/,
  );
});
test("Повреждённый архив не изменяется", async (t) => {
  const dir = await temp(t);
  await f.mkdir(join(dir, "resources"));
  await f.writeFile(archive(dir), "x");
  await assert.rejects(change(dir, "repair", () => {}));
  assert.equal(await f.readFile(archive(dir), "utf8"), "x");
});
const { knownRoots } = require("../dist/core.cjs");
const { diagnose, runProcess, exitMessage } = require("../dist/launch.cjs");
test("Обе папки на диске D и сторонний мод с отдельным EXE", async (t) => {
  assert.ok(
    knownRoots.includes("D:\\INST\\ProximityMusic(Yandex)\\ProximityMusic"),
  );
  assert.ok(knownRoots.includes("D:\\INST\\YandexMusicMod"));
  const dir = join(await temp(t), "YandexMusicMod");
  await f.mkdir(dir);
  await f.writeFile(join(dir, "Uninstall.exe"), "");
  assert.equal(await inspect(dir), null);
  await f.writeFile(join(dir, "Music Desktop.exe"), "");
  const c = (await scan([dir], {})).clients.find((x) => x.dir === dir);
  assert.equal(c.exe, "Music Desktop.exe");
  assert.match(c.kind, /Yandex Music Mod/);
  assert.equal(c.action, null);
  await f.writeFile(join(dir, "Yandex Music Mod.exe"), "");
  assert.equal((await inspect(dir)).exe, "Yandex Music Mod.exe");
  await assert.rejects(
    diagnose(c, () => {}),
    /изменился/,
  );
});
test("Коды завершения Windows", () => {
  assert.match(exitMessage(-1073741515, null), /0xc0000135.*DLL/);
  assert.match(exitMessage(0, null), /трей/);
});
test(
  "Запуск из пути со скобками, журнал и готовность мода",
  { skip: process.platform === "win32" },
  async (t) => {
    const dir = join(await temp(t), "ProximityMusic(Yandex)");
    await f.mkdir(dir);
    const p = join(dir, "Яндекс Музыка.exe"),
      journal = join(dir, "player.log"),
      events = [];
    await f.writeFile(p, "#!/bin/sh\nexit 23\n", { mode: 0o700 });
    await assert.rejects(
      runProcess(p, dir, (m) => events.push(m)),
      /0x00000017/,
    );
    assert.match(events.join("\n"), /PID .*завершение 23/);
    await f.writeFile(
      p,
      '#!/bin/sh\necho "2001-01-01T10:00:00Z $$ MOD_READY" >> player.log\nsleep 1\n',
    );
    await assert.rejects(
      runProcess(p, dir, () => {}, journal, 400),
      /не подтвердил/,
    );
    await f.writeFile(
      p,
      '#!/bin/sh\necho "$(date -u +%FT%T.%3NZ) $$ MOD_READY" >> player.log\nsleep 1\n',
    );
    assert.match(
      await runProcess(p, dir, () => {}, journal),
      /интерфейс мода загружен/,
    );
  },
);
const { PM_EXE, PM_RUNTIME, PM_OLD } = process.env;
test(
  "Новая копия, 81 страница и проверка файлов Electron",
  { skip: !(PM_EXE && PM_RUNTIME) },
  async (t) => {
    const dir = await temp(t);
    assert.ok(await verified(PM_EXE));
    const events = [];
    const dest = await install(
      PM_EXE,
      dir,
      require("7zip-bin").path7za,
      (m, p) => {
        if (m.startsWith("Встраиваем")) events.push(p);
      },
      PM_RUNTIME,
    );
    assert.equal(events.length, 81);
    assert.equal(events.at(-1), 100);
    const c = await inspect(dest);
    assert.equal(c.action, null);
    assert.equal(c.player, true);
    assert.match(await diagnose(c, () => {}), /Можно запускать/);
    await f.writeFile(join(dest, "ffmpeg.dll"), "broken");
    await assert.rejects(
      diagnose(c, () => {}),
      /ffmpeg.dll/,
    );
  },
);
test(
  "Восстановление версии 0.5 с отдельным ProximityPlayer",
  { skip: !(PM_OLD && PM_RUNTIME) },
  async (t) => {
    const dest = join(
      await temp(t),
      "INST",
      "ProximityMusic(Yandex)",
      "ProximityMusic",
    );
    await f.cp(PM_OLD, dest, { recursive: true });
    assert.equal((await inspect(dest)).action, "repair");
    const backup = archive(dest) + ".proximity-5.131.0.bak";
    const player = await change(dest, "repair", () => {}, PM_RUNTIME);
    assert.equal(player, join(dest, "ProximityPlayer"));
    assert.equal((await inspect(player)).player, true);
    assert.equal((await inspect(dest)).action, null);
    assert.deepEqual(await f.readFile(archive(dest)), await f.readFile(backup));
    const exe = "Яндекс Музыка.exe";
    assert.deepEqual(
      await f.readFile(join(dest, exe)),
      await f.readFile(join(PM_OLD, exe)),
    );
    assert.ok(
      (await scan([dest], {})).clients.some(
        (c) => c.dir === player && c.player,
      ),
    );
    await assert.rejects(
      change(dest, "repair", () => {}, PM_RUNTIME),
      /изменилось/,
    );
  },
);
test("Ручной выбор сохраняет конкретный EXE стороннего мода", async (t) => {
  const dir = join(await temp(t), "YandexMusicMod");
  await f.mkdir(dir);
  const preferred = join(dir, "Other Music Client.exe");
  for (const p of [
    preferred,
    join(dir, "Яндекс Музыка.exe"),
    join(dir, "Uninstall.exe"),
  ])
    await f.writeFile(p, "demo");
  const selected = (await scan([dir, preferred], {})).clients.find(
    (x) => x.dir === dir,
  );
  assert.equal(selected.exe, "Other Music Client.exe");
  assert.equal((await inspect(dir, selected.preferred)).exe, selected.exe);
  assert.notEqual((await inspect(dir, "Uninstall.exe")).exe, "Uninstall.exe");
});
