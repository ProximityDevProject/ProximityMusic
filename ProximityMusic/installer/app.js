const $ = (id) => document.getElementById(id);
let clients = [],
  profiles = [],
  selected = 0,
  busy = false,
  fresh = false,
  source = "",
  target = "",
  current = "",
  last = "";
const history = [];
function status(title, detail = "", percent, loading = false, error = false) {
  $("title").textContent = title;
  $("detail").textContent = detail;
  $("percent").textContent = percent == null ? "" : percent + "%";
  $("status").classList.toggle("error", error);
  $("progress").hidden = !loading;
  if (percent == null) $("progress").removeAttribute("value");
  else $("progress").value = percent;
  if (last !== title) {
    history.push(
      new Date().toLocaleTimeString("ru-RU") +
        "   " +
        title +
        (detail ? " — " + detail : ""),
    );
    last = title;
  }
}
function info() {
  const c = clients[selected];
  if (fresh) {
    if (!source)
      status(
        "Выберите источник",
        "Нажмите «Скачать» или укажите готовый дистрибутив. Без вашего действия загрузка не начнётся.",
      );
    else
      status(
        "Файл проверен",
        "Клиент с модом будет распакован в новую папку. Исходная установка сохранится.",
      );
  } else if (!c)
    status(
      "Клиент не найден",
      "Укажите установленную программу или создайте новую копию.",
    );
  else if (c.action === "repair")
    status(
      "Нужно исправить установку",
      "Оригинальный EXE несовместим с изменённым архивом. «Исправить» вернёт оригинал и создаст отдельный мод.",
    );
  else if (c.kind === "ProximityMusic • нет копии")
    status(
      "Нет проверенной резервной копии",
      "Восстановление недоступно. На вкладке «Новая копия» выберите другую папку.",
    );
  else if (c.player)
    status(
      "ProximityMusic",
      "Запуск • ProximityPlayer.exe. У мода отдельный профиль. Настройки — Alt+M.",
    );
  else if (c.action === "build")
    status(
      "Оригинал проверен",
      "Можно запустить Яндекс Музыку или создать мод в отдельной подпапке.",
    );
  else if (c.kind.startsWith("Яндекс Музыка • оригинал"))
    status(
      "Оригинал восстановлен",
      "Для запуска мода выберите ProximityMusic в списке выше.",
    );
  else if (c.exe)
    status(
      "Отдельный клиент",
      c.exe + " • Доступны проверка и запуск без изменения файлов.",
    );
  else
    status(
      "Запуск недоступен",
      "Проверьте папку клиента и укажите EXE вручную.",
    );
}
function controls() {
  document
    .querySelectorAll("button[data-op],nav button,.client")
    .forEach((el) => (el.disabled = busy));
  const c = clients[selected],
    local = !fresh && !!c;
  $("open").hidden = $("check").hidden = !local;
  $("launch").hidden =
    !local ||
    !c.exe ||
    c.action === "repair" ||
    c.kind === "ProximityMusic • нет копии";
  $("go").disabled = busy || (fresh && !(source && target));
  $("go").hidden = local && !c.action;
  $("go").className = local && !$("launch").hidden ? "secondary" : "primary";
  $("go").textContent = busy
    ? "Выполняется…"
    : fresh
      ? "Создать копию с модом"
      : !c
        ? "Новая копия"
        : c.action === "repair"
          ? "Исправить"
          : "Создать мод";
}
function render() {
  $("local").hidden = fresh;
  $("new").hidden = !fresh;
  $("fresh").classList.toggle("active", fresh);
  $("existing").classList.toggle("active", !fresh);
  $("found").textContent = "Найдено клиентов • " + clients.length;
  $("folders").textContent = "Папки AppData • " + profiles.length;
  $("list").replaceChildren();
  if (!clients.length)
    $("list").innerHTML =
      '<div class="empty"><div><b>Здесь появятся установленные клиенты</b><p>Профили и кэш доступны в разделе «Папки AppData»</p></div></div>';
  clients.forEach((c, i) => {
    const b = document.createElement("button");
    b.className = "client" + (selected === i ? " active" : "");
    b.innerHTML = "<div><b></b><p></p></div>";
    b.querySelector("b").textContent = c.kind + "  " + c.version;
    b.querySelector("p").textContent = c.dir;
    b.title = c.dir;
    b.onclick = () => {
      selected = i;
      render();
      info();
    };
    $("list").append(b);
  });
  if (!fresh)
    $("list").querySelector(".active")?.scrollIntoView({ block: "nearest" });
  $("target").textContent = target || "Выберите папку";
  $("target").title = target;
  $("file").textContent = source
    ? "Дистрибутив проверен"
    : "Яндекс Музыка • x64";
  $("fileInfo").textContent = source || "110,4 МБ с сервера Яндекса";
  $("fileInfo").title = source;
  controls();
}
async function run(op) {
  if (busy) return;
  busy = true;
  current = op;
  controls();
  try {
    const result = await music.run(op, selected);
    if (!result) {
      info();
      return;
    }
    if (result.error) {
      status(
        result.error === "Загрузка отменена."
          ? "Отменено"
          : "Не удалось завершить",
        result.error,
        undefined,
        false,
        true,
      );
      return;
    }
    if (result.data) {
      clients = result.data.clients;
      profiles = result.data.profiles;
      selected = Math.max(
        0,
        clients.findIndex((c) => c.dir === result.focus),
      );
      fresh = !clients.length && op !== "manual";
    }
    source = result.source;
    target = result.target;
    render();

    if (result.message)
      status(op === "manual" ? "Проверьте путь" : "Готово", result.message);
    else info();
  } catch (e) {
    status("Ошибка", e.message, undefined, false, true);
  } finally {
    busy = false;
    current = "";
    $("cancel").hidden = true;
    controls();
  }
}
music.status(({ title, detail, percent }) => {
  if (!busy) return;
  $("cancel").hidden = current !== "download";
  status(title, detail, percent, true);
});
function tab(value) {
  fresh = value;
  render();
  info();
}
$("existing").onclick = () => tab(false);
$("fresh").onclick = () => tab(true);
$("cancel").onclick = () => music.cancel();
$("go").onclick = () =>
  fresh ? run("new") : clients.length ? run("apply") : tab(true);
document
  .querySelectorAll("[data-op]")
  .forEach((b) => (b.onclick = () => run(b.dataset.op)));
const dialog = document.querySelector("dialog");
function modal(title, text) {
  $("copy").textContent = "Копировать";
  $("modalTitle").textContent = title;
  dialog.querySelector("pre").textContent = text;
  dialog.showModal();
}
$("folders").onclick = () =>
  modal("Профили и кэш", profiles.join("\n") || "Папки AppData не найдены.");
$("log").onclick = async () => {
  const data = busy ? null : await music.run("logs", selected);
  modal(
    "Журнал",
    history.slice(-20).join("\n") + "\n\n" + (data?.journal || ""),
  );
};
$("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText(
      dialog.querySelector("pre").textContent,
    );
    $("copy").textContent = "Скопировано";
  } catch {
    $("copy").textContent = "Выделите текст";
  }
};
$("close").onclick = () => dialog.close();
run("scan");
