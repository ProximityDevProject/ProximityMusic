use crate::discovery::{self, Client, Kind};
use eframe::egui::*;
use std::{path::PathBuf, sync::mpsc};
const WHITE: Color32 = Color32::WHITE;
const FAINT: Color32 = Color32::from_gray(161);
const ICON: &[u8] = include_bytes!("../icon.png");
enum Event {
    Downloading(Vec<PathBuf>),
    Done(Update),
}
enum Action {
    Scan,
    Patch(bool),
    Launch(PathBuf),
}
struct Update {
    setup: Option<PathBuf>,
    folders: Vec<PathBuf>,
    clients: Vec<Client>,
    focus: Option<PathBuf>,
    message: String,
}
struct Installer {
    setup: Option<PathBuf>,
    folders: Vec<PathBuf>,
    writing: bool,
    logo: TextureHandle,
    clients: Vec<Client>,
    selected: usize,
    manual: Vec<PathBuf>,
    pending: Option<mpsc::Receiver<Event>>,
    confirm: bool,
    message: String,
}
fn btn(ui: &mut Ui, label: &str, width: f32, primary: bool) -> bool {
    let fg = if primary { Color32::BLACK } else { WHITE };
    ui.add(
        Button::new(RichText::new(label).size(15.).color(fg))
            .fill(if primary {
                WHITE
            } else {
                Color32::from_gray(42)
            })
            .stroke(Stroke::NONE)
            .corner_radius(22)
            .min_size(vec2(width, 42.)),
    )
    .clicked()
}
impl Installer {
    fn new(ctx: &Context) -> Self {
        let pic = image::load_from_memory(ICON).unwrap().to_rgba8();
        let logo = ctx.load_texture(
            "planet",
            ColorImage::from_rgba_unmultiplied([pic.width() as _, pic.height() as _], &pic),
            Default::default(),
        );
        let mut app = Self {
            setup: None,
            folders: vec![],
            writing: false,
            logo,
            clients: vec![],
            selected: 0,
            manual: vec![],
            pending: None,
            confirm: false,
            message: String::new(),
        };
        app.start(ctx, None, Action::Scan);
        app
    }
    fn start(&mut self, ctx: &Context, choice: Option<PathBuf>, action: Action) {
        if self.pending.is_some() {
            return;
        }
        self.confirm = false;
        let mut focus = self.clients.get(self.selected).map(|c| c.path.clone());
        if let Some(dir) = choice {
            focus = Some(dir.join("resources/app.asar"));
            if !self.manual.contains(&dir) {
                self.manual.push(dir)
            }
        }
        let dirs = self.manual.clone();
        self.writing = matches!(action, Action::Patch(_));
        self.setup = None;
        self.message = match action {
            Action::Launch(_) => {
                "Завершите установку Яндекс Музыки. Затем поиск повторится автоматически."
            }
            Action::Scan => "Ищем установленные клиенты…",
            Action::Patch(true) => "Восстанавливаем оригинал…",
            Action::Patch(false) => "Сохраняем оригинал и устанавливаем мод… ",
        }
        .into();
        let (tx, rx) = mpsc::channel();
        self.pending = Some(rx);
        let ctx = ctx.clone();
        std::thread::spawn(move || {
            let mut message = String::new();
            if let Action::Launch(ref path) = action {
                focus = None;
                #[cfg(windows)]
                if let Err(e) = crate::download::launch(path) {
                    message = format!("Ошибка • {e:#}");
                }
                #[cfg(not(windows))]
                {
                    message = format!("Установщик Windows загружен в {}", path.display());
                }
            }
            if let (Action::Patch(restore), Some(path)) = (&action, &focus) {
                let restore = *restore;
                message = match crate::install(path, restore) {
                    Ok(()) if restore => "Готово. Оригинальный клиент восстановлен.".into(),
                    Ok(()) => "Готово. Откройте Яндекс Музыку и нажмите Alt+M.".into(),
                    Err(e) => format!("Ошибка • {e:#}"),
                };
            }
            let scan = discovery::scan(&dirs);
            let mut setup = None;
            if scan.needs_client() && message.is_empty() {
                let _ = tx.send(Event::Downloading(scan.folders.clone()));
                ctx.request_repaint();
                if let Some(local) = discovery::appdata(true) {
                    match crate::download::prepare(&local) {
                        Ok(path) => {
                            setup = Some(path);
                            message=if matches!(action,Action::Launch(_)){"Клиент пока не найден. Завершите установку и повторите поиск."}else{"Оригинальный установщик 5.131.0 x64 готов. SHA-512 проверена. Запустите установку Яндекс Музыки."}.into();
                        }
                        Err(e) => message = format!("Ошибка загрузки • {e:#}"),
                    }
                } else {
                    message = "Не удалось найти папку LocalAppData.".into();
                }
            }
            let _ = tx.send(Event::Done(Update {
                clients: scan.clients,
                folders: scan.folders,
                setup,
                focus,
                message,
            }));
            ctx.request_repaint();
        });
    }
    fn refresh(&mut self, ctx: &Context) {
        let Some(rx) = &self.pending else { return };
        match rx.try_recv() {
            Ok(Event::Downloading(folders)) => {
                self.folders = folders;
                self.message =
                    "Проверяем кэш и загружаем официальный установщик Яндекс Музыки • 110 МБ"
                        .into();
                ctx.request_repaint();
            }
            Ok(Event::Done(update)) => {
                self.folders = update.folders;
                self.setup = update.setup;
                self.pending = None;
                self.message = update.message;
                self.clients = update.clients;
                self.selected = self
                    .clients
                    .iter()
                    .position(|c| Some(&c.path) == update.focus.as_ref())
                    .unwrap_or(0);
            }
            Err(mpsc::TryRecvError::Disconnected) => {
                self.pending = None;
                self.message = "Проверка прервана. Повторите поиск.".into();
            }
            _ => {}
        }
    }
    fn brand(&self, ui: &mut Ui) {
        ui.vertical_centered(|ui| {
            ui.add_space(44.);
            ui.label(
                RichText::new("P R O X I M I T Y    /    M U S I C")
                    .size(12.)
                    .color(FAINT),
            );
            ui.add_space(40.);
            ui.add(
                Image::new(&self.logo)
                    .fit_to_exact_size(Vec2::splat(258.))
                    .corner_radius(36),
            );
            ui.add_space(22.);
            ui.label(
                RichText::new("ProximityMusic")
                    .size(28.)
                    .strong()
                    .color(WHITE),
            );
            ui.label(
                RichText::new("Мод для Яндекс Музыки")
                    .size(15.)
                    .color(FAINT),
            );
            ui.add_space(60.);
            ui.label(
                RichText::new("v0.4.0     •     Windows x64")
                    .size(13.)
                    .color(FAINT),
            );
        });
    }
    fn content(&mut self, ui: &mut Ui) {
        let ctx = ui.ctx().clone();
        let busy = self.pending.is_some();
        ui.spacing_mut().item_spacing = vec2(8., 8.);
        ui.label(
            RichText::new("Установка мода")
                .size(31.)
                .color(WHITE)
                .strong(),
        );
        ui.label(
            RichText::new("Поддерживается Яндекс Музыка 5.131.0 x64")
                .size(15.)
                .color(FAINT),
        );
        ui.add_space(8.);
        ui.horizontal(|ui| {
            ui.label(
                RichText::new(format!(
                    "Клиенты • {}    Папки AppData • {}",
                    self.clients.len(),
                    self.folders.len()
                ))
                .color(FAINT),
            )
            .on_hover_text(
                self.folders
                    .iter()
                    .map(|p| p.display().to_string())
                    .collect::<Vec<_>>()
                    .join("\n"),
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                ui.add_enabled_ui(!busy, |ui| {
                    if ui
                        .add(
                            Button::new(RichText::new("Повторить поиск").color(WHITE)).frame(false),
                        )
                        .clicked()
                    {
                        self.start(&ctx, None, Action::Scan);
                    }
                });
            });
        });
        let top = ui.cursor().min.y;
        if self.clients.is_empty() {
            Frame::new()
                .fill(Color32::from_gray(27))
                .corner_radius(16)
                .show(ui, |ui| {
                    ui.set_min_size(vec2(ui.available_width(), 220.));
                    ui.vertical_centered(|ui| {
                        ui.add_space(24.);
                        if busy {
                            ui.spinner();
                        } else {
                            ui.label(
                                RichText::new(if self.setup.is_some() {
                                    "Яндекс Музыка • 5.131.0 x64"
                                } else {
                                    "Клиент не найден"
                                })
                                .size(19.)
                                .color(WHITE),
                            );
                            ui.label(
                                RichText::new(if self.folders.is_empty() {
                                    "В стандартных папках нет установленного клиента"
                                } else {
                                    "Найдены данные приложений без установленного клиента"
                                })
                                .size(14.)
                                .color(FAINT),
                            );
                        }
                        ui.add_space(8.);
                        for folder in &self.folders {
                            if let Some(name) = folder.file_name() {
                                let name = name.to_string_lossy();
                                let role = if name.ends_with("-updater") {
                                    "Кэш обновлений"
                                } else {
                                    "Профиль"
                                };
                                ui.label(
                                    RichText::new(format!("{role}   /   {name}"))
                                        .size(14.)
                                        .color(FAINT),
                                )
                                .on_hover_text(folder.display().to_string());
                            }
                        }
                    });
                });
        } else {
            ui.add_enabled_ui(!busy, |ui| {
                ScrollArea::vertical()
                    .max_height(220.)
                    .auto_shrink([false, true])
                    .show(ui, |ui| {
                        for (i, c) in self.clients.iter().enumerate() {
                            let active = i == self.selected;
                            let (rect, response) = ui.allocate_exact_size(
                                vec2(ui.available_width(), 67.),
                                Sense::click(),
                            );
                            let painter = ui.painter();
                            painter.rect(
                                rect,
                                15,
                                Color32::from_gray(if active {
                                    37
                                } else if response.hovered() {
                                    33
                                } else {
                                    25
                                }),
                                Stroke::new(
                                    1_f32,
                                    if active {
                                        WHITE
                                    } else {
                                        Color32::from_gray(52)
                                    },
                                ),
                                StrokeKind::Inside,
                            );
                            let center = rect.left_center() + vec2(24., 0.);
                            painter.circle_stroke(
                                center,
                                8.,
                                Stroke::new(1.5_f32, if active { WHITE } else { FAINT }),
                            );
                            if active {
                                painter.circle_filled(center, 4., WHITE);
                            }
                            let text = rect.shrink2(vec2(12., 10.));
                            let mut inner = ui.new_child(
                                UiBuilder::new()
                                    .max_rect(Rect::from_min_max(
                                        text.min + vec2(32., 2.),
                                        text.max,
                                    ))
                                    .layout(Layout::top_down(Align::Min))
                                    .sense(Sense::hover()),
                            );
                            inner.spacing_mut().item_spacing.y = 5.;
                            inner.add(
                                Label::new(
                                    RichText::new(format!("{}    {}", c.kind.title(), c.version))
                                        .size(16.)
                                        .color(WHITE)
                                        .strong(),
                                )
                                .truncate()
                                .selectable(false)
                                .sense(Sense::hover()),
                            );
                            let path = c
                                .path
                                .parent()
                                .and_then(|p| p.parent())
                                .unwrap_or(&c.path)
                                .display()
                                .to_string();
                            inner.add(
                                Label::new(RichText::new(&path).size(13.).color(FAINT))
                                    .truncate()
                                    .selectable(false)
                                    .sense(Sense::hover()),
                            );
                            if response
                                .on_hover_text(&path)
                                .on_hover_cursor(CursorIcon::PointingHand)
                                .clicked()
                            {
                                self.selected = i;
                                self.confirm = false;
                                self.message.clear();
                            }
                        }
                    });
            });
        }
        ui.add_space((top + 234. - ui.cursor().min.y).max(0.));
        let kind = self.clients.get(self.selected).map(|c| c.kind);
        let restore = kind == Some(Kind::Proximity);
        let ready = self.setup.is_some() || matches!(kind, Some(Kind::Original | Kind::Proximity));
        let detail = if !self.message.is_empty() {
            self.message.as_str()
        } else if self.confirm {
            if restore {
                "Закройте Яндекс Музыку в трее. Вернуть оригинальный app.asar из резервной копии?"
            } else {
                "Закройте Яндекс Музыку в трее. Сохранить резервную копию и изменить app.asar?"
            }
        } else {
            kind.map(Kind::detail)
                .unwrap_or("Проверяем стандартные папки и записи установленных программ.")
        };
        let bottom = ui.max_rect().bottom();
        ui.scope_builder(
            UiBuilder::new().max_rect(Rect::from_min_max(
                ui.cursor().min,
                pos2(ui.max_rect().right(), bottom - 58.),
            )),
            |ui| {
                ScrollArea::vertical().id_salt("detail").show(ui, |ui| {
                    if busy {
                        ui.spinner();
                    }
                    ui.label(RichText::new(detail).size(15.).color(
                        if busy || self.confirm || !self.message.is_empty() {
                            WHITE
                        } else {
                            FAINT
                        },
                    ));
                });
            },
        );
        ui.with_layout(Layout::bottom_up(Align::Min), |ui| {
            ui.allocate_ui_with_layout(
                vec2(ui.available_width(), 42.),
                Layout::left_to_right(Align::Center),
                |ui| {
                    ui.add_enabled_ui(!busy, |ui| {
                        if self.confirm {
                            if btn(ui, "Отмена", 155., false) {
                                self.confirm = false;
                            }
                        } else {
                            #[cfg(windows)]
                            if btn(ui, "Выбрать файл", 155., false) {
                                if let Some(exe) = rfd::FileDialog::new()
                                    .set_title("Выберите Яндекс Музыка.exe")
                                    .add_filter("Яндекс Музыка", &["exe"])
                                    .pick_file()
                                {
                                    if let Some(dir) = exe.parent() {
                                        self.start(&ctx, Some(dir.to_owned()), Action::Scan);
                                    }
                                }
                            }
                            #[cfg(not(windows))]
                            ui.add_enabled_ui(false, |ui| {
                                btn(ui, "Выбрать файл", 155., false);
                            });
                        }
                        ui.add_enabled_ui(ready, |ui| {
                            let title = if self.setup.is_some() {
                                "Установить Яндекс Музыку"
                            } else if self.confirm {
                                "Подтвердить"
                            } else if restore {
                                "Восстановить"
                            } else {
                                "Установить мод"
                            };
                            if btn(ui, title, ui.available_width() - 2., true) {
                                if let Some(path) = self.setup.take() {
                                    self.start(&ctx, None, Action::Launch(path));
                                } else if self.confirm {
                                    self.start(&ctx, None, Action::Patch(restore))
                                } else {
                                    self.confirm = true;
                                    self.message.clear();
                                }
                            }
                        });
                    });
                },
            );
        });
    }
}
impl eframe::App for Installer {
    fn update(&mut self, ctx: &Context, _: &mut eframe::Frame) {
        self.refresh(ctx);
        if self.writing && self.pending.is_some() && ctx.input(|i| i.viewport().close_requested()) {
            ctx.send_viewport_cmd(ViewportCommand::CancelClose);
        }
        SidePanel::left("brand")
            .exact_width(290.)
            .resizable(false)
            .show_separator_line(false)
            .frame(Frame::new().fill(Color32::BLACK))
            .show(ctx, |ui| self.brand(ui));
        CentralPanel::default()
            .frame(Frame::new().fill(Color32::from_gray(16)).inner_margin(32))
            .show(ctx, |ui| self.content(ui));
    }
}
pub fn run() -> eframe::Result {
    let viewport = ViewportBuilder::default()
        .with_inner_size([835., 546.])
        .with_min_inner_size([780., 530.])
        .with_icon(eframe::icon_data::from_png_bytes(ICON).unwrap());
    eframe::run_native(
        "ProximityMusic  •  Установщик",
        eframe::NativeOptions {
            viewport,
            ..Default::default()
        },
        Box::new(|cc| Ok(Box::new(Installer::new(&cc.egui_ctx)))),
    )
}
