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
  await assert.rejects(change(dir, "patch", () => {}));
  assert.equal(await f.readFile(archive(dir), "utf8"), "x");
});
test(
  "Официальный дистрибутив, 81 страница и откат",
  { skip: !process.env.PM_EXE },
  async (t) => {
    const dir = await temp(t);
    assert.ok(await verified(process.env.PM_EXE));
    const events = [];
    const dest = await install(
      process.env.PM_EXE,
      dir,
      require("7zip-bin").path7za,
      (m, p) => {
        if (m.startsWith("Встраиваем")) events.push(p);
      },
    );
    assert.equal(events.length, 81);
    assert.equal(events.at(-1), 100);
    assert.equal((await inspect(dest)).action, "restore");
    await change(dest, "restore", () => {});
    assert.equal((await inspect(dest)).action, "patch");
    assert.ok(
      (await f.readFile(archive(dest))).equals(
        await f.readFile(archive(dest) + ".proximity-5.131.0.bak"),
      ),
    );
  },
);
