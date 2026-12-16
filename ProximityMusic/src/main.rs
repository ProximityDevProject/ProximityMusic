#![cfg_attr(windows, windows_subsystem = "windows")]
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{fs, io::Write, path::Path};

const ORIGINAL: &str = "6cda331fc72790245a7e93b31266cd03eb29fdd067b5e4e0738abe44c87349c7";
const TAGS: &str = r#"<link rel="stylesheet" href="/proximity/theme.css"><script defer src="/proximity/settings.js"></script>"#;
fn hash(data: &[u8]) -> String {
    format!("{:x}", Sha256::digest(data))
}

fn entry(blob: &mut Vec<u8>, bytes: &[u8]) -> Value {
    let offset = blob.len();
    blob.extend_from_slice(bytes);
    let block = 4194304;
    json!({"size":bytes.len(),"offset":offset.to_string(),"integrity":{"algorithm":"SHA256","hash":hash(bytes),"blockSize":block,"blocks":bytes.chunks(block).map(hash).collect::<Vec<_>>()}})
}
fn pages(files: &mut Value, blob: &mut Vec<u8>) -> Result<usize> {
    let mut count = 0;
    for (name, file) in files.as_object_mut().context("ASAR directory")? {
        if file.get("files").is_some() {
            count += pages(&mut file["files"], blob)?;
        } else if name.ends_with(".html") && !matches!(name.as_str(), "oauth.html" | "webview.html")
        {
            let offset: usize = file["offset"].as_str().context("offset")?.parse()?;
            let size = file["size"].as_u64().context("size")? as usize;
            let html = std::str::from_utf8(
                blob.get(offset..offset.checked_add(size).context("range")?)
                    .context("page")?,
            )?;
            ensure!(
                html.contains("</head>") && !html.contains("/proximity/"),
                "Неизвестный шаблон {name}"
            );
            let new = html.replacen("</head>", &format!("{TAGS}</head>"), 1);
            *file = entry(blob, new.as_bytes());
            count += 1;
        }
    }
    Ok(count)
}
fn patch(data: &[u8]) -> Result<Vec<u8>> {
    ensure!(
        hash(data) == ORIGINAL,
        "Поддерживается только оригинальная Яндекс Музыка 5.131.0 x64. Файлы не изменены."
    );
    let word = |i: usize| u32::from_le_bytes(data[i..i + 4].try_into().unwrap()) as usize;
    let mut tree: Value = serde_json::from_slice(&data[16..16 + word(12)])?;
    let mut blob = data[8 + word(4)..].to_vec();
    let app = &mut tree["files"]["app"]["files"];
    ensure!(pages(app, &mut blob)? == 81, "Структура клиента изменилась");
    app["proximity"] = json!({"files":{
    "theme.css":entry(&mut blob,include_bytes!("../ui/theme.css")),
    "settings.js":entry(&mut blob,include_bytes!("../ui/settings.js")),
    "icon.png":entry(&mut blob,include_bytes!("../icon.png"))
    }});
    let header = serde_json::to_vec(&tree)?;
    let len = header.len() as u32;
    let padded = len.next_multiple_of(4);
    let mut archive = Vec::with_capacity(16 + padded as usize + blob.len());
    for word in [4, padded + 8, padded + 4, len] {
        archive.extend(word.to_le_bytes());
    }
    archive.extend(header);
    archive.resize(16 + padded as usize, 0);
    archive.extend(blob);
    Ok(archive)
}

fn create(path: &Path, data: &[u8]) -> Result<()> {
    let mut f = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(path)?;
    f.write_all(data)?;
    f.sync_all()?;
    Ok(())
}
fn install(path: &Path, restore: bool) -> Result<()> {
    ensure!(
        path.file_name().is_some_and(|n| n == "app.asar") && !path.is_symlink(),
        "Выберите resources/app.asar"
    );
    let backup = path.with_file_name("app.asar.proximity-5.131.0.bak");
    let temp = path.with_file_name("app.asar.proximity.tmp");
    let current = fs::read(path)?;
    let output = if restore {
        let original = fs::read(&backup).context("Нет резервной копии")?;
        ensure!(
            patch(&original)? == current,
            "Установленный архив изменился. Откат отменён, чтобы не затронуть обновление."
        );
        original
    } else {
        let modified = patch(&current)?;
        if backup.try_exists()? {
            ensure!(fs::read(&backup)? == current, "Резервная копия отличается");
        } else {
            create(&backup, &current)?;
        }
        modified
    };
    create(&temp, &output)?;
    let result = (|| -> Result<()> {
        ensure!(
            fs::read(&temp)? == output && fs::read(path)? == current,
            "Архив изменился во время записи"
        );
        fs::rename(&temp, path).context("Закройте Яндекс Музыку, включая значок в трее")?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}

#[cfg(windows)]
fn main() {
    use rfd::{MessageButtons, MessageDialog as Dialog, MessageDialogResult as Answer};
    let dialog = || Dialog::new().set_title("ProximityMusic  •  5.131.0 x64");
    let action=dialog().set_description("Закройте Яндекс Музыку, включая значок в трее. Да — установить мод. Нет — восстановить оригинал. Затем укажите Яндекс Музыка.exe. Мод меняет resources/app.asar и сохраняет оригинал рядом.").set_buttons(MessageButtons::YesNoCancel).show();
    let restore = match action {
        Answer::Yes => false,
        Answer::No => true,
        _ => return,
    };
    let mut picker = rfd::FileDialog::new()
        .set_title("Выберите Яндекс Музыка.exe")
        .add_filter("Яндекс Музыка", &["exe"]);
    if let Some(dir) = std::env::var_os("LOCALAPPDATA") {
        picker = picker.set_directory(Path::new(&dir).join("Programs"));
    }
    if let Some(exe) = picker.pick_file() {
        let path = exe.with_file_name("resources").join("app.asar");
        let msg = match install(&path, restore) {
            Ok(()) if restore => "Оригинал восстановлен.".into(),
            Ok(()) => {
                "Мод установлен. Запустите Яндекс Музыку обычным способом. Настройки — Alt+M."
                    .into()
            }
            Err(e) => format!("{}\n{e:#}", path.display()),
        };
        dialog().set_description(msg).show();
    }
}
#[cfg(not(windows))]
fn main() -> Result<()> {
    let args: Vec<_> = std::env::args().collect();
    ensure!(
        args.len() == 3 && matches!(args[1].as_str(), "install" | "restore"),
        "install|restore path/to/app.asar"
    );
    install(Path::new(&args[2]), args[1] == "restore")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounds_and_hashes() {
        let mut blob = b"test".to_vec();
        let meta = entry(&mut blob, b"hello");
        assert_eq!(meta["offset"], "4");
        assert_eq!(meta["integrity"]["blocks"][0], hash(b"hello"));
        assert_eq!(&blob[4..], b"hello");
    }
    #[test]
    fn reject_unknown() {
        assert!(patch(b"different version").is_err());
    }
    #[test]
    fn scope() {
        let mut blob = vec![];
        let meta = entry(&mut blob, b"<head></head>");
        let mut files = json!({"oauth.html":meta,"webview.html":meta,"index.html":meta});
        assert_eq!(pages(&mut files, &mut blob).unwrap(), 1);
        assert_eq!(files["oauth.html"], meta);
        assert_eq!(files["webview.html"], meta);
        assert_eq!(files["index.html"]["offset"], "13");
    }
}
