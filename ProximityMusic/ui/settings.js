(() => {
  if (document.getElementById("pm-launch")) return;
  const key = "proximity.ui.v1";
  const defaults = {
    theme: true,
    font: "",
    large: false,
    mono: false,
    still: false,
    radius: 14,
    hide: false,
  };
  const state = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved?.system) state.font = "Segoe UI";
    for (const k in defaults) {
      if (typeof saved?.[k] === typeof defaults[k]) state[k] = saved[k];
    }
  } catch {}
  const launch = document.createElement("button");
  launch.id = "pm-launch";
  launch.title = "ProximityMusic · Alt+M";
  launch.setAttribute("aria-label", launch.title);
  const panel = document.createElement("dialog");
  panel.id = "pm-settings";
  panel.setAttribute("aria-label", "ProximityMusic");
  panel.innerHTML = `
    <header><img src="/proximity/icon.png" alt=""><div><strong>ProximityMusic</strong><small>v0.5.0 • Alt + M</small></div></header>
    <label>Чёрная тема<input type="checkbox" name="theme"></label>
    <label>Скругление <output></output><input type="range" min="0" max="24" name="radius"></label>
    <label>Шрифт<select name="font"><option value="">Стандартный</option><option>Segoe UI</option><option>Arial</option><option>Verdana</option><option>Consolas</option></select></label>
    <label>Крупный текст треков<input type="checkbox" name="large"></label>
    <label>Чёрно-белые обложки<input type="checkbox" name="mono"></label>
    <label>Уменьшить движение<input type="checkbox" name="still"></label>
    <label>Скрыть кнопку мода<input type="checkbox" name="hide"></label>
    <footer><button>Сбросить</button><button>Готово</button></footer>`;
  document.body.append(launch, panel);
  function render() {
    const root = document.documentElement;
    Object.assign(root.dataset, {
      pm: state.theme ? "on" : "off",
      pmLarge: state.large,
      pmMono: state.mono,
      pmFont: state.font ? "system" : "native",
      pmStill: state.still,
    });
    const select = panel.querySelector("select");
    select.value = state.font;
    root.style.setProperty("--pm-font", select.value || "Segoe UI");
    state.radius = Math.min(24, Math.max(0, state.radius));
    root.style.setProperty("--pm-radius", state.radius + "px");
    launch.hidden = state.hide;
    panel.querySelector("output").textContent = state.radius + " px";
    for (const el of panel.querySelectorAll("input")) {
      if (el.type === "range") el.value = state.radius;
      else el.checked = state[el.name];
    }
    try {
      localStorage.setItem(key, JSON.stringify(state));
      panel.querySelector("small").textContent =
        "Настройки сохранены • Alt + M";
    } catch {
      panel.querySelector("small").textContent =
        "Настройки действуют до перезапуска";
    }
  }
  panel.oninput = ({ target }) => {
    state[target.name] =
      target.tagName === "SELECT"
        ? target.value
        : target.type === "range"
          ? target.valueAsNumber
          : target.checked;
    render();
  };
  panel.querySelector("footer button").onclick = () => {
    Object.assign(state, defaults);
    render();
  };
  panel.querySelector("footer button:last-child").onclick = () => panel.close();
  launch.onclick = () => panel.showModal();
  document.addEventListener("keydown", (e) => {
    if (e.altKey && e.code === "KeyM" && !e.repeat) {
      e.preventDefault();
      panel.open ? panel.close() : panel.showModal();
    }
  });
  render();
})();
