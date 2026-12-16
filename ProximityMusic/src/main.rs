#![cfg_attr(windows, windows_subsystem = "windows")]
use eframe::egui::*;
use std::{
    fs,
    path::PathBuf,
    sync::mpsc,
    time::{Duration, Instant},
};
#[cfg(windows)]
mod media;
const ICON: &[u8] = include_bytes!("../icon.png");
const WHITE: Color32 = Color32::WHITE;
const MUTE: Color32 = Color32::from_gray(165);
#[derive(Default)]
struct Track {
    sources: Vec<String>,
    selected: String,
    title: String,
    artist: String,
    position: f64,
    length: f64,
    playing: bool,
    cover: Option<Vec<u8>>,
    message: String,
}
impl Track {
    fn label(&self) -> String {
        if self.artist.is_empty() {
            self.title.clone()
        } else {
            format!("{} — {}", self.artist, self.title)
        }
    }
}
#[derive(Debug, PartialEq)]
enum Action {
    Source(String),
    Toggle,
    Next,
    Prev,
    Pause,
    Seek(f64),
}
fn is_music(id: &str) -> bool {
    let s = id.to_lowercase();
    (s.contains("yandex") || s.contains("яндекс")) && (s.contains("music") || s.contains("музык"))
}
fn clock(t: f64) -> String {
    let s = t as u64;
    format!("{}:{:02}", s / 60, s % 60)
}
fn texture(ctx: &Context, data: &[u8]) -> Option<TextureHandle> {
    let mut reader = image::ImageReader::new(std::io::Cursor::new(data))
        .with_guessed_format()
        .ok()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(4096);
    limits.max_image_height = Some(4096);
    reader.limits(limits);
    let pic = reader.decode().ok()?.thumbnail(512, 512).to_rgba8();
    Some(ctx.load_texture(
        "cover",
        ColorImage::from_rgba_unmultiplied([pic.width() as _, pic.height() as _], &pic),
        Default::default(),
    ))
}
#[derive(Default, serde::Serialize, serde::Deserialize)]
struct Library {
    favorites: Vec<String>,
    history: Vec<String>,
}
impl Library {
    fn remember(&mut self, s: String) {
        self.history.retain(|v| v != &s);
        self.history.insert(0, s);
        self.history.truncate(100);
    }
    fn toggle(&mut self, s: String) {
        if let Some(i) = self.favorites.iter().position(|v| v == &s) {
            self.favorites.remove(i);
        } else {
            self.favorites.insert(0, s)
        }
    }
}
struct App {
    tx: mpsc::Sender<Action>,
    rx: mpsc::Receiver<Track>,
    track: Track,
    logo: TextureHandle,
    cover: Option<TextureHandle>,
    path: Option<PathBuf>,
    lib: Library,
    tab: usize,
    query: String,
    timer: Option<Instant>,
    pin: bool,
    drag: Option<f64>,
    save_error: bool,
}
fn pill(ui: &mut Ui, label: &str, active: bool) -> bool {
    ui.add(
        Button::new(RichText::new(label).size(14.).color(if active {
            Color32::BLACK
        } else {
            WHITE
        }))
        .fill(if active {
            WHITE
        } else {
            Color32::from_gray(32)
        })
        .corner_radius(18)
        .min_size(vec2(58., 34.)),
    )
    .clicked()
}
impl App {
    fn new(ctx: &Context) -> Self {
        let (tx, cmd) = mpsc::channel::<Action>();
        let (out, rx) = mpsc::channel::<Track>();
        #[cfg(windows)]
        {
            let c = ctx.clone();
            std::thread::spawn(move || media::worker(cmd, out, c));
        }
        #[cfg(not(windows))]
        drop((cmd, out));
        let path = std::env::var_os("LOCALAPPDATA")
            .map(|p| PathBuf::from(p).join("ProximityMusic/library.json"));
        let lib = path
            .as_ref()
            .and_then(|p| fs::read(p).ok())
            .and_then(|d| serde_json::from_slice(&d).ok())
            .unwrap_or_default();
        let mut v = Visuals::dark();
        v.panel_fill = Color32::from_gray(10);
        v.selection.bg_fill = Color32::from_gray(72);
        v.override_text_color = Some(WHITE);
        v.widgets.inactive.bg_fill = Color32::from_gray(37);
        v.widgets.hovered.bg_fill = Color32::from_gray(60);
        v.widgets.active.bg_fill = Color32::from_gray(75);
        ctx.set_visuals(v);
        Self {
            tx,
            rx,
            logo: texture(ctx, ICON).unwrap(),
            cover: None,
            track: Track::default(),
            path,
            lib,
            tab: 0,
            query: String::new(),
            timer: None,
            pin: false,
            drag: None,
            save_error: false,
        }
    }
    fn save_library(&mut self) {
        self.save_error = self.path.as_ref().is_none_or(|p| {
            let write = || -> std::io::Result<()> {
                fs::create_dir_all(p.parent().unwrap())?;
                let tmp = p.with_extension("tmp");
                fs::write(&tmp, serde_json::to_vec(&self.lib)?)?;
                fs::rename(tmp, p)
            };
            write().is_err()
        })
    }
    fn receive(&mut self, ctx: &Context) {
        while let Ok(mut t) = self.rx.try_recv() {
            if t.label() != self.track.label() {
                self.drag = None;
                self.cover = t.cover.take().and_then(|d| texture(ctx, &d));
            }
            if t.playing && !t.title.is_empty() && self.lib.history.first() != Some(&t.label()) {
                self.lib.remember(t.label());
                self.save_library();
            }
            self.track = t;
        }
        if let Some(end) = self.timer {
            if Instant::now() >= end {
                self.timer = None;
                let _ = self.tx.send(Action::Pause);
            } else {
                ctx.request_repaint_after(Duration::from_secs(1));
            }
        }
    }
    fn player(&mut self, ui: &mut Ui) {
        let t = &self.track;
        let online = !t.title.is_empty();
        ui.vertical_centered(|ui| {
            let size = (ui.available_height() - 330.)
                .clamp(128., 310.)
                .min(ui.available_width());
            ui.add(
                Image::new(self.cover.as_ref().unwrap_or(&self.logo))
                    .fit_to_exact_size(Vec2::splat(size))
                    .corner_radius(24),
            );
            ui.add_space(13.);
            ui.label(
                RichText::new(if !online {
                    "Я Н Д Е К С   М У З Ы К А"
                } else if t.playing {
                    "С Е Й Ч А С   И Г Р А Е Т"
                } else {
                    "П А У З А"
                })
                .size(10.)
                .color(MUTE),
            );
            ui.add(
                Label::new(
                    RichText::new(if online {
                        &t.title
                    } else {
                        "Включите музыку"
                    })
                    .strong()
                    .size(24.),
                )
                .truncate(),
            )
            .on_hover_text(&t.title);
            ui.add(
                Label::new(
                    RichText::new(if !t.message.is_empty() {
                        &t.message
                    } else if online {
                        &t.artist
                    } else {
                        "Откройте приложение Яндекс Музыки для Windows"
                    })
                    .size(14.)
                    .color(MUTE),
                )
                .truncate(),
            );
            ui.add_space(10.);
            ui.add_enabled_ui(online, |ui| {
                let mut p = self.drag.unwrap_or(t.position);
                ui.spacing_mut().slider_width = ui.available_width();
                ui.visuals_mut().selection.bg_fill = WHITE;
                ui.visuals_mut().widgets.inactive.bg_fill = WHITE;
                let r = ui.add_enabled(
                    t.length > 0.,
                    Slider::new(&mut p, 0.0..=t.length.max(1.))
                        .show_value(false)
                        .trailing_fill(true),
                );
                if r.dragged() {
                    self.drag = Some(p);
                }
                if r.drag_stopped() || r.changed() && !r.dragged() {
                    self.drag = None;
                    let _ = self.tx.send(Action::Seek(p));
                }
                ui.horizontal(|ui| {
                    ui.label(RichText::new(clock(p)).color(MUTE));
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        ui.label(RichText::new(clock(t.length)).color(MUTE));
                    });
                });
                ui.horizontal(|ui| {
                    ui.add_space(((ui.available_width() - 204.) / 2.).max(0.));
                    for (i, a) in [Action::Prev, Action::Toggle, Action::Next]
                        .into_iter()
                        .enumerate()
                    {
                        let (rect, r) = ui.allocate_exact_size(Vec2::splat(56.), Sense::click());
                        let c = rect.center();
                        let color = if i == 1 { Color32::BLACK } else { WHITE };
                        ui.painter().circle_filled(
                            c,
                            if r.hovered() { 28. } else { 26. },
                            if i == 1 {
                                WHITE
                            } else {
                                Color32::from_gray(32)
                            },
                        );
                        if i == 1 && t.playing {
                            for x in [-5., 5.] {
                                ui.painter().rect_filled(
                                    Rect::from_center_size(c + vec2(x, 0.), vec2(5., 18.)),
                                    1,
                                    color,
                                );
                            }
                        } else {
                            let d = if i == 0 { -1. } else { 1. };
                            ui.painter().add(Shape::convex_polygon(
                                vec![
                                    c + vec2(-6. * d, -9.),
                                    c + vec2(8. * d, 0.),
                                    c + vec2(-6. * d, 9.),
                                ],
                                color,
                                Stroke::NONE,
                            ));
                            if i != 1 {
                                ui.painter().rect_filled(
                                    Rect::from_center_size(c + vec2(9. * d, 0.), vec2(3., 18.)),
                                    1,
                                    color,
                                );
                            }
                        }
                        if r.clicked() {
                            let _ = self.tx.send(a);
                        }
                        r.on_hover_text(["Назад", "Пуск / пауза", "Далее"][i]);
                    }
                });
            });
        });
        ui.add_space(12.);
        ui.horizontal(|ui| {
            let label = self.track.label();
            let saved = self.lib.favorites.contains(&label);
            if online
                && pill(
                    ui,
                    if saved {
                        "В избранном"
                    } else {
                        "+ Избранное"
                    },
                    saved,
                )
            {
                self.lib.toggle(label);
                self.save_library();
            }
            if let Some(end) = self.timer {
                if pill(
                    ui,
                    &format!(
                        "Отменить • {}",
                        clock(end.saturating_duration_since(Instant::now()).as_secs_f64())
                    ),
                    true,
                ) {
                    self.timer = None;
                }
            } else {
                ui.label(RichText::new("Сон").color(MUTE));
                for n in [15, 30, 60] {
                    if pill(ui, &format!("{n} мин"), false) {
                        self.timer = Some(Instant::now() + Duration::from_secs(n * 60));
                    }
                }
            }
        });
        ui.add_space(6.);
        ui.horizontal(|ui| {
            ui.label(RichText::new("Источник").color(MUTE));
            let current = &self.track.selected;
            let mut choice = current.clone();
            let auto = "Яндекс Музыка • авто";
            ComboBox::from_id_salt("source")
                .width(ui.available_width() - 8.)
                .truncate()
                .selected_text(if current.is_empty() { auto } else { current })
                .show_ui(ui, |ui| {
                    ui.selectable_value(&mut choice, String::new(), auto);
                    for id in &self.track.sources {
                        ui.selectable_value(&mut choice, id.clone(), id);
                    }
                });
            if choice != *current {
                self.timer = None;
                let _ = self.tx.send(Action::Source(choice));
            }
        });
    }
}
impl eframe::App for App {
    fn update(&mut self, ctx: &Context, _: &mut eframe::Frame) {
        self.receive(ctx);
        CentralPanel::default()
            .frame(Frame::new().fill(Color32::from_gray(10)).inner_margin(22))
            .show(ctx, |ui| {
                ui.spacing_mut().item_spacing = vec2(8., 6.);
                ui.spacing_mut().button_padding = vec2(10., 5.);
                ui.horizontal(|ui| {
                    ui.add(
                        Image::new(&self.logo)
                            .fit_to_exact_size(Vec2::splat(32.))
                            .corner_radius(8),
                    );
                    ui.label(RichText::new("ProximityMusic").strong().size(19.));
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        if pill(ui, "Поверх окон", self.pin) {
                            self.pin = !self.pin;
                            ctx.send_viewport_cmd(ViewportCommand::WindowLevel(if self.pin {
                                WindowLevel::AlwaysOnTop
                            } else {
                                WindowLevel::Normal
                            }));
                        }
                    });
                });
                ui.add_space(8.);
                ui.horizontal(|ui| {
                    for (i, name) in ["Плеер", "Избранное", "История"].iter().enumerate()
                    {
                        if pill(ui, name, self.tab == i) {
                            self.tab = i;
                            self.query.clear();
                        }
                    }
                });
                ui.add_space(12.);
                if self.save_error {
                    ui.label("Ошибка записи библиотеки");
                }
                if self.tab == 0 {
                    self.player(ui);
                } else {
                    ui.horizontal(|ui| {
                        ui.add(
                            TextEdit::singleline(&mut self.query)
                                .hint_text("Трек или исполнитель")
                                .desired_width(ui.available_width() - 100.),
                        );
                        if self.tab == 2 && pill(ui, "Очистить", false) {
                            self.lib.history.clear();
                            self.save_library();
                        }
                    });
                    ui.add_space(6.);
                    let q = self.query.to_lowercase();
                    let mut change = None;
                    let items = if self.tab == 1 {
                        &self.lib.favorites
                    } else {
                        &self.lib.history
                    };
                    ScrollArea::vertical().show(ui, |ui| {
                        let mut count = 0;
                        for song in items.iter().filter(|s| s.to_lowercase().contains(&q)) {
                            count += 1;
                            ui.horizontal(|ui| {
                                let saved = self.lib.favorites.contains(song);
                                if pill(ui, if saved { "−" } else { "+" }, saved) {
                                    change = Some(song.clone());
                                }
                                if ui
                                    .add_sized(
                                        [ui.available_width(), 34.],
                                        Label::new(song).truncate().sense(Sense::click()),
                                    )
                                    .on_hover_text(format!("{song}\nНажмите, чтобы скопировать"))
                                    .clicked()
                                {
                                    ctx.copy_text(song.clone());
                                }
                            });
                            ui.separator();
                        }
                        if count == 0 {
                            ui.label(
                                RichText::new(if q.is_empty() {
                                    "Здесь пока нет треков"
                                } else {
                                    "Совпадений нет"
                                })
                                .color(MUTE),
                            );
                        }
                    });
                    if let Some(song) = change {
                        self.lib.toggle(song);
                        self.save_library();
                    }
                }
            });
    }
}
fn main() -> eframe::Result {
    let viewport = ViewportBuilder::default()
        .with_inner_size([470., 740.])
        .with_min_inner_size([450., 630.])
        .with_icon(eframe::icon_data::from_png_bytes(ICON).unwrap());
    eframe::run_native(
        "ProximityMusic",
        eframe::NativeOptions {
            viewport,
            ..Default::default()
        },
        Box::new(|cc| Ok(Box::new(App::new(&cc.egui_ctx)))),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sources() {
        assert!(is_music("ru.yandex.desktop.music"));
        assert!(is_music("Яндекс Музыка.exe"));
        assert!(!is_music("Yandex Browser"));
        assert!(!is_music("OtherMusic"));
    }
    #[test]
    fn library() {
        let mut l = Library::default();
        for n in 0..110 {
            l.remember(n.to_string());
        }
        l.remember("23".into());
        assert_eq!(l.history.len(), 100);
        assert_eq!(l.history[0], "23");
        l.toggle("Группа".into());
        let mut back: Library = serde_json::from_slice(&serde_json::to_vec(&l).unwrap()).unwrap();
        assert_eq!(back.favorites, ["Группа"]);
        back.toggle("Группа".into());
        assert!(back.favorites.is_empty());
    }
    #[test]
    fn screens() {
        let ctx = Context::default();
        let mut a = App::new(&ctx);
        a.path = None;
        a.lib = Library::default();
        let mut frame = eframe::Frame::_new_kittest();
        for tab in 0..3 {
            a.tab = tab;
            let out = ctx.run(
                RawInput {
                    screen_rect: Some(Rect::from_min_size(Pos2::ZERO, vec2(450., 630.))),
                    ..Default::default()
                },
                |c| eframe::App::update(&mut a, c, &mut frame),
            );
            assert!(!out.shapes.is_empty());
        }
    }
}
