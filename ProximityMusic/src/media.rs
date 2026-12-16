use super::*;
use windows::{
    core::Result,
    Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session,
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    },
    Storage::Streams::DataReader,
    Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED},
};

fn artwork(s: &Session) -> Result<Vec<u8>> {
    let stream = s
        .TryGetMediaPropertiesAsync()?
        .get()?
        .Thumbnail()?
        .OpenReadAsync()?
        .get()?;
    let size = stream.Size()?;
    if size > 5_000_000 {
        return Ok(vec![]);
    }
    let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
    let n = reader.LoadAsync(size as u32)?.get()?;
    let mut bytes = vec![0; n as usize];
    reader.ReadBytes(&mut bytes)?;
    Ok(bytes)
}

fn snapshot(s: &Session) -> Result<Track> {
    let m = s.TryGetMediaPropertiesAsync()?.get()?;
    let playing = s.GetPlaybackInfo()?.PlaybackStatus()? == Status::Playing;
    let mut t = Track {
        title: m.Title()?.to_string(),
        artist: m.Artist()?.to_string(),
        playing,
        ..Default::default()
    };
    if let Ok(line) = s.GetTimelineProperties() {
        t.length = line.EndTime()?.Duration as f64 / 1e7;
        t.position = line.Position()?.Duration as f64 / 1e7;
        if playing {
            let unix = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs_f64();
            let age = unix + 11644473600. - line.LastUpdatedTime()?.UniversalTime as f64 / 1e7;
            if (0.0..t.length).contains(&age) {
                t.position += age;
            }
        }
        t.position = t.position.clamp(0., t.length.max(0.));
    }
    Ok(t)
}

fn apply(s: &Session, c: Action) -> Result<bool> {
    match c {
        Action::Source(_) => return Ok(false),
        Action::Next => s.TrySkipNextAsync()?,
        Action::Prev => s.TrySkipPreviousAsync()?,
        Action::Toggle => s.TryTogglePlayPauseAsync()?,
        Action::Pause => s.TryPauseAsync()?,
        Action::Seek(p) => s.TryChangePlaybackPositionAsync((p * 1e7) as i64)?,
    }
    .get()
}

pub fn worker(rx: mpsc::Receiver<Action>, tx: mpsc::Sender<Track>, ctx: Context) {
    let Ok(manager) = (|| -> Result<Manager> {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
        Manager::RequestAsync()?.get()
    })() else {
        let _ = tx.send(Track {
            message: "Windows не предоставила доступ к медиасессиям".into(),
            ..Default::default()
        });
        ctx.request_repaint();
        return;
    };
    let mut previous = String::new();
    let mut selected = String::new();
    let mut error_until = Instant::now();
    loop {
        let mut track = Track::default();
        let mut session = None;
        let mut sources = Vec::new();
        if let Ok(all) = manager.GetSessions() {
            for s in all {
                let id = s.SourceAppUserModelId().unwrap_or_default().to_string();
                if id.is_empty() {
                    continue;
                }
                if session.is_none()
                    && (if selected.is_empty() {
                        is_music(&id)
                    } else {
                        id == selected
                    })
                {
                    session = Some(s);
                }
                if !sources.contains(&id) {
                    sources.push(id);
                }
            }
        }
        if let Some(s) = &session {
            track = snapshot(s).unwrap_or_else(|_| Track {
                message: "Не удалось прочитать данные трека".into(),
                ..Default::default()
            });
            if !track.title.is_empty() && previous != track.label() {
                track.cover = Some(artwork(s).unwrap_or_default());
            }
        }
        track.sources = sources;
        track.selected = selected.clone();
        previous = track.label();
        if Instant::now() < error_until {
            track.message = "Плеер не принял команду".into();
        }
        let delay = if track.playing { 750 } else { 1800 };
        if tx.send(track).is_err() {
            break;
        }
        ctx.request_repaint();
        match rx.recv_timeout(Duration::from_millis(delay)) {
            Ok(Action::Source(id)) => {
                selected = id;
                previous.clear();
            }
            Ok(c) => {
                if !session
                    .as_ref()
                    .is_some_and(|s| apply(s, c).unwrap_or(false))
                {
                    error_until = Instant::now() + Duration::from_secs(3)
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            _ => {}
        }
    }
}
