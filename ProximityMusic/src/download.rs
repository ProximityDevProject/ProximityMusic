use anyhow::{ensure, Context, Result};
use sha2::{Digest, Sha512};
use std::{
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
    process::Command,
};

const FILE: &str = "Yandex_Music_x64_5.131.0.exe";
const SIZE: u64 = 110362600;
// Published in stable/latest.yml for the build supported by the ASAR patch.
const SHA512:&str="4ff723a28daf982280ae78e51c38efd1f78beb27c53bb3a6b40f702df8dadd2c1c3833e266733aa57838465f0cd15a22cb9099de3dcb50f511cae6e77586ff81";

fn verified(path: &Path) -> Result<()> {
    let mut f = File::open(path)?;
    ensure!(f.metadata()?.len() == SIZE, "Неверный размер установщика");
    let mut hash = Sha512::new();
    std::io::copy(&mut f, &mut hash)?;
    ensure!(
        format!("{:x}", hash.finalize()) == SHA512,
        "Контрольная сумма SHA-512 не совпала"
    );
    Ok(())
}

pub fn prepare(local: &Path) -> Result<PathBuf> {
    let dir = local.join("ProximityMusic/Downloads");
    fs::create_dir_all(&dir)?;
    let dest = dir.join(FILE);
    if verified(&dest).is_ok() {
        return Ok(dest);
    }
    let temp = tempfile::Builder::new()
        .prefix("music-")
        .tempfile_in(&dir)?;
    // Reuse a matching original installer, never execute anything from the updater cache.
    let cache = local.join("yandexmusic-updater");
    for path in [
        cache.join("installer.exe"),
        cache.join("pending").join(FILE),
        cache.join("pending/installer.exe"),
    ] {
        if verified(&path).is_ok() {
            std::io::copy(&mut File::open(path)?.take(SIZE), &mut temp.as_file())?;
            return finish(temp, dest);
        }
    }
    #[cfg(windows)]
    let curl = PathBuf::from(std::env::var_os("SystemRoot").context("Не найдена Windows")?)
        .join("System32/curl.exe");
    #[cfg(not(windows))]
    let curl = "curl";
    let mut cmd = Command::new(curl);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let status = cmd
        .args([
            "-q",
            "--fail",
            "--silent",
            "--show-error",
            "--proto",
            "=https",
            "--connect-timeout",
            "15",
            "--max-time",
            "300",
            "--max-filesize",
            &SIZE.to_string(),
        ])
        .arg(format!(
            "https://music-desktop-application.s3.yandex.net/stable/{FILE}"
        ))
        .stdout(temp.reopen()?)
        .status()
        .context("Не удалось запустить системный curl")?;
    ensure!(
        status.success(),
        "Не удалось скачать Яндекс Музыку ({status}). Проверьте соединение и повторите поиск."
    );
    finish(temp, dest)
}
fn finish(temp: tempfile::NamedTempFile, dest: PathBuf) -> Result<PathBuf> {
    temp.as_file().sync_all()?;
    verified(temp.path())?;
    temp.persist(&dest)?;
    Ok(dest)
}

#[cfg(windows)]
pub fn launch(path: &Path) -> Result<()> {
    verified(path)?;
    let status = Command::new(path)
        .status()
        .context("Не удалось открыть установщик Яндекса")?;
    ensure!(status.success(), "Установщик завершился с кодом {status}");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn invalid_file() {
        let temp = tempfile::NamedTempFile::new().unwrap();
        assert!(verified(temp.path()).is_err());
    }
    #[test]
    #[ignore = "Downloads the official 110 MB installer"]
    fn official() {
        let root = tempfile::tempdir().unwrap();
        let path = prepare(root.path()).unwrap();
        verified(&path).unwrap();
        let cache = root.path().join("yandexmusic-updater/pending");
        fs::create_dir_all(&cache).unwrap();
        fs::rename(&path, cache.join(FILE)).unwrap();
        assert_eq!(prepare(root.path()).unwrap(), path);
        verified(&cache.join(FILE)).unwrap();
        verified(&path).unwrap();
    }
}
