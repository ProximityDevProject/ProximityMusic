use crate::discovery::{self, Client, Kind};
use eframe::egui::*;
use std::{path::PathBuf, sync::mpsc};
const WHITE: Color32 = Color32::WHITE;
const FAINT: Color32 = Color32::from_gray(161);
const ICON: &[u8] = include_bytes!("../icon.png");
struct Update {
    clients: Vec<Client>,
    focus: Option<PathBuf>,
    message: String,
}
struct Installer {
    logo: TextureHandle,
    clients: Vec<Client>,
    selected: usize,
    manual: Vec<PathBuf>,
    pending: Option<mpsc::Receiver<Update>>,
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
            logo,
            clients: vec![],
            selected: 0,
            manual: vec![],
            pending: None,
            confirm: false,
            message: String::new(),
        };
        app.start(ctx, None, None);
        app
    }
    fn start(&mut self, ctx: &Context, choice: Option<PathBuf>, action: Option<bool>) {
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
        self.message = match action {
            None => "Ищем установленные клиенты…",
            Some(true) => "Восстанавливаем оригинал…",
            Some(false) => "Сохраняем оригинал и устанавливаем мод… ",
        }
        .into();
        let (tx, rx) = mpsc::channel();
        self.pending = Some(rx);
        let ctx = ctx.clone();
        std::thread::spawn(move || {
            let mut message = String::new();
            if let (Some(restore), Some(path)) = (action, &focus) {
                message = match crate::install(path, restore) {
                    Ok(()) if restore => "Готово. Оригинальный клиент восстановлен.".into(),
                    Ok(()) => "Готово. Откройте Яндекс Музыку и нажмите Alt+M.".into(),
                    Err(e) => format!("Ошибка • {e:#}"),
                };
            }
            let clients = discovery::scan(&dirs);
            let _ = tx.send(Update {
                clients,
                focus,
                message,
            });
            ctx.request_repaint();
        });
    }
    fn refresh(&mut self) {
        let Some(rx) = &self.pending else { return };
        match rx.try_recv() {
            Ok(update) => {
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
                RichText::new("v0.3.0     •     Windows x64")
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
            ui.label(RichText::new(format!("Найдено • {}", self.clients.len())).color(FAINT));
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                ui.add_enabled_ui(!busy, |ui| {
                    if ui
                        .add(
                            Button::new(RichText::new("Повторить поиск").color(WHITE)).frame(false),
                        )
                        .clicked()
                    {
                        self.start(&ctx, None, None);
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
                        ui.add_space(57.);
                        if busy {
                            ui.spinner();
                        } else {
                            ui.label(RichText::new("Клиент не найден").size(18.).color(WHITE));
                            ui.label(
                                RichText::new("Выберите файл Яндекс Музыка.exe вручную")
                                    .color(FAINT),
                            );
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
        let ready = matches!(kind, Some(Kind::Original | Kind::Proximity));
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
                                        self.start(&ctx, Some(dir.to_owned()), None);
                                    }
                                }
                            }
                            #[cfg(not(windows))]
                            ui.add_enabled_ui(false, |ui| {
                                btn(ui, "Выбрать файл", 155., false);
                            });
                        }
                        ui.add_enabled_ui(ready, |ui| {
                            let title = if self.confirm {
                                "Подтвердить"
                            } else if restore {
                                "Восстановить"
                            } else {
                                "Установить мод"
                            };
                            if btn(ui, title, ui.available_width() - 2., true) {
                                if self.confirm {
                                    self.start(&ctx, None, Some(restore))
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
        self.refresh();
        if self.pending.is_some() && ctx.input(|i| i.viewport().close_requested()) {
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
