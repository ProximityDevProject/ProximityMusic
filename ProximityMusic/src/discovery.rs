use super::{hash, ORIGINAL};
use serde_json::Value;
use std::{
    fs,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
};

// The 0.2 and 0.3 installers ship the same renderer.
const MOD: &str = "7fb01876d54b85da3df3f4c580dd4cbc5312211abc2b62d87e0773bdfd665c5b";
pub const BACKUP: &str = "app.asar.proximity-5.131.0.bak";
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Original,
    Proximity,
    OtherMod,
    Unknown,
    Unsupported,
    Damaged,
    MissingBackup,
    Conflict,
}
impl Kind {
    pub fn title(self) -> &'static str {
        match self {
            Self::Original | Self::Conflict => "Яндекс Музыка • Оригинал",
            Self::Proximity | Self::MissingBackup => "ProximityMusic",
            Self::OtherMod => "Yandex Music Mod",
            Self::Unknown => "Неизвестная сборка",
            Self::Unsupported => "Яндекс Музыка • другая сборка",
            Self::Damaged => "Не удалось прочитать клиент",
        }
    }
    pub fn detail(self) -> &'static str {
        match self {
            Self::Original => "Оригинал проверен. Перед установкой сохраним резервную копию.",
            Self::Proximity => "Мод установлен. Настройки в клиенте открываются по Alt+M.",
            Self::OtherMod => "Найден сторонний мод. Выберите оригинальную Яндекс Музыку.",
            Self::Unknown => "Не удалось подтвердить сборку. Изменения заблокированы.",
            Self::Unsupported => {
                "Сборка отличается от поддерживаемой 5.131.0 x64. Установка недоступна."
            }
            Self::Damaged => "Проверьте папку клиента и доступ к resources/app.asar.",
            Self::MissingBackup => {
                "Мод найден, но нет проверенной резервной копии. Откат недоступен."
            }
            Self::Conflict => "Резервная копия отличается от оригинала. Установка заблокирована.",
        }
    }
}
#[derive(Clone, Debug)]
pub struct Client {
    pub path: PathBuf,
    pub kind: Kind,
    pub version: String,
}

fn metadata(file: &mut fs::File) -> Option<(Value, bool)> {
    let mut prefix = [0; 16];
    file.read_exact(&mut prefix).ok()?;
    let word = |i: usize| u32::from_le_bytes(prefix[i..i + 4].try_into().unwrap()) as usize;
    let size = word(12);
    if word(0) != 4 || size > 16_777_216 || word(4) != size.next_multiple_of(4) + 8 {
        return None;
    }
    let mut bytes = vec![0; size];
    file.read_exact(&mut bytes).ok()?;
    let tree: Value = serde_json::from_slice(&bytes).ok()?;
    let entry = &tree["files"]["package.json"];
    let len = entry["size"].as_u64()?;
    if len > 1024 * 1024 {
        return None;
    }
    let offset = entry["offset"]
        .as_str()?
        .parse::<u64>()
        .ok()?
        .checked_add(8 + word(4) as u64)?;
    file.seek(SeekFrom::Start(offset)).ok()?;
    bytes.resize(len as usize, 0);
    file.read_exact(&mut bytes).ok()?;
    Some((
        serde_json::from_slice(&bytes).ok()?,
        tree["files"]["app"]["files"]
            .get("yandexMusicMod")
            .is_some(),
    ))
}
fn identify(package: &Value, marker: bool) -> Kind {
    if marker
        || package["name"] == "YandexMusicMod"
        || package["meta"]["APP_ID"] == "ru.yandex.desktop.music.mod"
        || package["build"]["appId"] == "ru.yandex.desktop.music.mod"
    {
        Kind::OtherMod
    } else if package["name"] == "YandexMusic" {
        Kind::Unsupported
    } else {
        Kind::Unknown
    }
}
fn digest(path: &Path) -> Option<String> {
    let data = fs::File::open(path).ok()?;
    if !matches!(data.metadata().ok()?.len(), 55358387 | 64726885) {
        return None;
    }
    let mut bytes = Vec::new();
    data.take(65000000).read_to_end(&mut bytes).ok()?;
    Some(hash(&bytes))
}
fn inspect(path: &Path) -> Option<(Kind, String)> {
    let backup = path.with_file_name(BACKUP);
    if path.is_symlink() {
        return None;
    }
    let info = if path.exists() {
        let mut f = fs::File::open(path).ok()?;
        let info = metadata(&mut f)?;
        let trusted = match digest(path).as_deref() {
            Some(ORIGINAL) => Some(
                if !backup.try_exists().unwrap_or(true)
                    || digest(&backup).as_deref() == Some(ORIGINAL)
                {
                    Kind::Original
                } else {
                    Kind::Conflict
                },
            ),
            Some(MOD) => Some(if digest(&backup).as_deref() == Some(ORIGINAL) {
                Kind::Proximity
            } else {
                Kind::MissingBackup
            }),
            _ => None,
        };
        if let Some(k) = trusted {
            return Some((k, "5.131.0".into()));
        }
        info
    } else {
        let app = path.with_file_name("app");
        let f = fs::File::open(app.join("package.json")).ok()?;
        let p = serde_json::from_reader(f.take(1024 * 1024)).ok()?;
        (p, app.join("app/yandexMusicMod").is_dir())
    };
    let version = info.0["version"]
        .as_str()
        .unwrap_or("")
        .chars()
        .filter(|c| c.is_ascii_digit() || *c == '.')
        .take(24)
        .collect();
    Some((identify(&info.0, info.1), version))
}
fn likely(s: &str) -> bool {
    let s = s.to_lowercase();
    (s.contains("yandex") || s.contains("яндекс")) && (s.contains("music") || s.contains("музык"))
        || s.contains("proximitymusic")
}
#[cfg(windows)]
fn registered(dirs: &mut Vec<PathBuf>) {
    use winreg::{enums::*, RegKey};
    for root in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        for view in [KEY_WOW64_32KEY, KEY_WOW64_64KEY] {
            let Ok(list) = RegKey::predef(root).open_subkey_with_flags(
                r"Software\Microsoft\Windows\CurrentVersion\Uninstall",
                KEY_READ | view,
            ) else {
                continue;
            };
            for id in list.enum_keys().flatten() {
                let Ok(key) = list.open_subkey(&id) else {
                    continue;
                };
                if !likely(
                    &key.get_value::<String, _>("DisplayName")
                        .unwrap_or_default(),
                ) {
                    continue;
                }
                if let Ok(s) = key.get_value::<String, _>("InstallLocation") {
                    dirs.push(s.trim_matches('"').into())
                }
                if let Ok(s) = key.get_value::<String, _>("DisplayIcon") {
                    let exe = s.split(',').next().unwrap_or("").trim_matches('"');
                    if let Some(p) = Path::new(exe).parent() {
                        dirs.push(p.to_owned());
                    }
                }
            }
        }
    }
}
pub fn scan(manual: &[PathBuf]) -> Vec<Client> {
    let mut dirs = manual.to_vec();
    #[cfg(windows)]
    registered(&mut dirs);
    for key in [
        "LOCALAPPDATA",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "ProgramW6432",
        "APPDATA",
    ] {
        if let Some(base) = std::env::var_os(key).map(PathBuf::from) {
            for root in [base.join("Programs"), base] {
                for child in fs::read_dir(root).into_iter().flatten().flatten() {
                    if likely(&child.file_name().to_string_lossy()) {
                        dirs.push(child.path());
                    }
                }
            }
        }
    }
    collect(dirs, manual)
}
fn collect(dirs: Vec<PathBuf>, manual: &[PathBuf]) -> Vec<Client> {
    let mut seen = std::collections::HashSet::new();
    let mut out = vec![];
    for dir in dirs {
        if !dir.is_absolute() || !dir.is_dir() {
            continue;
        }
        let path = dir.join("resources/app.asar");
        if !manual.contains(&dir)
            && !path.exists()
            && !path.with_file_name("app/package.json").exists()
        {
            continue;
        }
        if !seen.insert(dir.canonicalize().unwrap_or(dir)) {
            continue;
        }
        let (kind, version) = inspect(&path).unwrap_or((Kind::Damaged, String::new()));
        out.push(Client {
            path,
            kind,
            version,
        })
    }
    out.sort_by_key(|c| {
        (
            match c.kind {
                Kind::Original => 0,
                Kind::Proximity => 1,
                _ => 2,
            },
            c.path.clone(),
        )
    });
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn similar_names_do_not_grant_write_access() {
        assert!(likely("Яндекс Музыка"));
        assert!(likely("YandexMusicMod"));
        assert!(!likely("Yandex Browser"));
        assert_eq!(
            identify(&json!({"name":"YandexMusic","version":"5.131.0"}), false),
            Kind::Unsupported
        );
        assert_eq!(
            identify(&json!({"name":"YandexMusicMod"}), false),
            Kind::OtherMod
        );
        assert_eq!(
            identify(
                &json!({"meta":{"APP_ID":"ru.yandex.desktop.music.mod"}}),
                false
            ),
            Kind::OtherMod
        );
        assert_eq!(identify(&json!({}), true), Kind::OtherMod);
        assert_eq!(identify(&json!({}), false), Kind::Unknown);
    }
    #[test]
    fn duplicate_paths_and_broken_archives() {
        let root = std::env::temp_dir().join(format!("pm-discovery-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let dir = root.join("resources");
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("app.asar"), [255; 16]).unwrap();
        let result = collect(vec![root.clone(), root.clone()], &[]);
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].kind, Kind::Damaged);
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    #[ignore = "Pass a copy of the official archive in PM_TEST_ASAR"]
    fn roundtrip() {
        let src = PathBuf::from(std::env::var_os("PM_TEST_ASAR").unwrap());
        let dir = std::env::temp_dir().join(format!("pm-roundtrip-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("app.asar");
        fs::copy(&src, &path).unwrap();
        assert_eq!(inspect(&path).unwrap().0, Kind::Original);
        crate::install(&path, false).unwrap();
        assert_eq!(inspect(&path).unwrap().0, Kind::Proximity);
        assert!(crate::install(&path, false).is_err());
        crate::install(&path, true).unwrap();
        assert_eq!(digest(&path), Some(ORIGINAL.into()));
        fs::write(dir.join(BACKUP), b"other").unwrap();
        assert_eq!(inspect(&path).unwrap().0, Kind::Conflict);
        assert!(crate::install(&path, false).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
}
