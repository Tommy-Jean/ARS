//! "Computer freedom" (Tommy's list, 2026-12-18), OFF unless he switches it on in Settings.
//! With it on, ARS may:
//! - READ and LIST anywhere in his own folders (home, the folders he shared, other drives),
//!   never hidden/config folders, app data, system folders, or files that look like secrets;
//! - CREATE new files and folders there (never overwriting: an existing file is a change);
//! - CHANGE or DELETE a file only after he clicks Allow (the webview asks; deleting goes to
//!   the Trash / Recycle Bin, never a permanent delete).
//! It never runs programs, never creates launchers or executables, and never touches
//! startup folders. Every action is logged on the Activity page (webview).
//! This and folders.rs are the only Rust files allowed to touch the file system
//! (`npm run check:no-fs`); this is the only one allowed to write, always through `target()`.

use std::io::Write;
use std::path::{Component, Path, PathBuf};

use crate::folders;

const MAX_WRITE: usize = 1_000_000;
/// Files ARS never creates or changes: things that run when clicked or at login.
const BLOCKED_EXT: &[&str] = &["exe", "bat", "cmd", "com", "scr", "msi", "msix", "lnk", "url", "vbs", "vbe", "js", "jse", "wsf", "ps1", "psm1", "reg", "desktop", "service", "dll", "so", "dylib", "app", "appimage", "deb", "rpm", "sys", "inf", "hta", "cpl", "jar"];

/// The user's home folder.
pub fn home() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from).filter(|p| p.is_absolute())
}

/// "~/notes.md" -> "/home/darkrai/notes.md".
pub fn expand(raw: &str) -> Result<PathBuf, String> {
    let raw = raw.trim().trim_matches(|c| c == '"' || c == '\'');
    if raw.is_empty() || raw.len() > 1000 || raw.chars().any(|c| c.is_control()) {
        return Err("That isn't a valid path.".into());
    }
    // Checked on the text itself: Windows long paths (\\?\...) don't treat ".." as "go up".
    if raw.split(['/', '\\']).any(|seg| seg.trim() == "..") {
        return Err("No .. in paths, please.".into());
    }
    let p = if raw == "~" || raw.starts_with("~/") || raw.starts_with("~\\") {
        home().ok_or("No home folder found.")?.join(raw[1..].trim_start_matches(['/', '\\']))
    } else {
        PathBuf::from(raw)
    };
    if !p.is_absolute() {
        return Err("Give a full path (or one starting with ~).".into());
    }
    Ok(p)
}

/// Where ARS may look and create with computer freedom on: home, the shared folders, and other drives/mounts.
pub fn roots(shared: &[PathBuf]) -> Vec<PathBuf> {
    let mut r: Vec<PathBuf> = shared.to_vec();
    if let Some(h) = home() { r.push(h); }
    #[cfg(target_os = "linux")]
    for m in ["/media", "/mnt", "/run/media"] { r.push(PathBuf::from(m)); }
    #[cfg(windows)]
    for d in b'D'..=b'Z' {
        let p = PathBuf::from(format!("{}:\\", d as char));
        if p.exists() { r.push(p); }
    }
    r.into_iter().filter_map(|p| std::fs::canonicalize(p).ok()).collect()
}

/// Off-limits even with computer freedom: hidden/config folders, app data, system folders, secrets.
fn forbidden(real: &Path) -> Option<&'static str> {
    for c in real.components() {
        let Component::Normal(name) = c else { continue };
        let n = name.to_string_lossy();
        let low = n.to_ascii_lowercase();
        if n.starts_with('.') { return Some("ARS stays out of hidden and settings folders."); }
        if ["appdata", "programdata", "windows", "program files", "program files (x86)", "$recycle.bin", "system volume information", "dev.ars.app", "snap"].contains(&low.as_str()) {
            return Some("ARS stays out of system and app-data folders.");
        }
        if folders::secretish(&n) { return Some("ARS doesn't touch files that look like passwords or keys."); }
    }
    None
}

/// Resolve and check a path ARS wants to read or list.
pub fn readable(shared: &[PathBuf], raw: &str) -> Result<PathBuf, String> {
    let p = expand(raw)?;
    let real = std::fs::canonicalize(&p).map_err(|_| "That path doesn't exist.".to_string())?;
    if !roots(shared).iter().any(|r| real.starts_with(r)) {
        return Err("That's outside your folders (ARS stays in your home folder, shared folders and other drives).".into());
    }
    if let Some(why) = forbidden(&real) { return Err(why.into()); }
    Ok(real)
}

/// Resolve and check a file ARS wants to create or change. The closest existing folder is
/// resolved for real (symlinks and `..` included), so nothing lands outside the allowed places.
fn target(shared: &[PathBuf], raw: &str) -> Result<PathBuf, String> {
    let p = expand(raw)?;
    let name = p.file_name().ok_or("That path has no file name.")?.to_string_lossy().to_string();
    if p.components().any(|c| matches!(c, Component::ParentDir)) { return Err("No .. in paths, please.".into()); }
    let ext = Path::new(&name).extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    if BLOCKED_EXT.contains(&ext.as_str()) {
        return Err(format!("ARS doesn't create or change .{ext} files (they can run programs)."));
    }
    // The nearest folder that exists, resolved for real; the rest gets created under it.
    let mut base = p.parent().ok_or("No folder for that file.")?.to_path_buf();
    let mut rest: Vec<std::ffi::OsString> = Vec::new();
    while !base.exists() {
        rest.push(base.file_name().ok_or("That folder can't be created.")?.to_os_string());
        base = base.parent().ok_or("That folder can't be created.")?.to_path_buf();
    }
    let mut real = std::fs::canonicalize(&base).map_err(|_| "That folder can't be opened.".to_string())?;
    for part in rest.into_iter().rev() { real.push(part); }
    real.push(&name);
    if !roots(shared).iter().any(|r| real.starts_with(r)) {
        return Err("ARS only creates things in your home folder, shared folders or other drives.".into());
    }
    if let Some(why) = forbidden(&real) { return Err(why.into()); }
    Ok(real)
}

fn check_size(text: &str) -> Result<(), String> {
    if text.len() > MAX_WRITE { Err("That's too much text for one file (1 MB max).".into()) } else { Ok(()) }
}

/// A NEW file. Never overwrites: if it exists, that's a change (which needs Allow).
pub fn create(shared: &[PathBuf], raw: &str, text: &str) -> Result<String, String> {
    check_size(text)?;
    let path = target(shared, raw)?;
    if let Some(dir) = path.parent() { std::fs::create_dir_all(dir).map_err(|e| format!("Couldn't make the folder ({e}).") )?; }
    let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::AlreadyExists { "That file already exists (changing it needs your OK).".to_string() } else { format!("Couldn't create it ({e}).") }
    })?;
    f.write_all(text.as_bytes()).map_err(|e| format!("Couldn't write it ({e})."))?;
    Ok(folders::pretty(&path))
}

/// A new folder (and any missing folders above it).
pub fn mkdir(shared: &[PathBuf], raw: &str) -> Result<String, String> {
    let path = target(shared, &format!("{}/x", raw.trim().trim_end_matches(['/', '\\'])))?;
    let dir = path.parent().ok_or("No folder.")?.to_path_buf();
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't make the folder ({e})."))?;
    Ok(folders::pretty(&dir))
}

/// Change an existing file (replace its text, or add to the end). Only after Tommy clicked Allow.
pub fn change(shared: &[PathBuf], raw: &str, text: &str, append: bool) -> Result<String, String> {
    check_size(text)?;
    let path = target(shared, raw)?;
    if !path.is_file() { return Err("That file doesn't exist (ARS can create it instead).".into()); }
    let mut f = std::fs::OpenOptions::new().write(true).append(append).truncate(!append).open(&path).map_err(|e| format!("Couldn't open it ({e})."))?;
    f.write_all(text.as_bytes()).map_err(|e| format!("Couldn't write it ({e})."))?;
    Ok(folders::pretty(&path))
}

/// Move a file or folder to the Trash / Recycle Bin. Only after Tommy clicked Allow.
pub fn delete(shared: &[PathBuf], raw: &str) -> Result<String, String> {
    let path = readable(shared, raw)?;
    if roots(shared).iter().any(|r| r == &path) { return Err("ARS won't delete a whole home folder or drive.".into()); }
    trash::delete(&path).map_err(|e| format!("Couldn't move it to the trash ({e})."))?;
    Ok(folders::pretty(&path))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        // Not the system temp folder: on Windows that's inside AppData, which ARS refuses on purpose.
        let d = Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join(format!("ars-computer-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::canonicalize(d).unwrap()
    }

    #[test]
    fn creates_new_files_but_never_overwrites() {
        let d = tmp("create");
        let shared = vec![d.clone()];
        let f = d.join("plan").join("notes.md");
        create(&shared, f.to_str().unwrap(), "hello").unwrap();
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "hello");
        assert!(create(&shared, f.to_str().unwrap(), "again").unwrap_err().contains("already exists"));
        change(&shared, f.to_str().unwrap(), " world", true).unwrap();
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "hello world");
        change(&shared, f.to_str().unwrap(), "new", false).unwrap();
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "new");
    }

    #[test]
    fn refuses_runnable_files_hidden_folders_secrets_and_escapes() {
        let d = tmp("refuse");
        let shared = vec![d.clone()];
        assert!(create(&shared, d.join("run.bat").to_str().unwrap(), "x").unwrap_err().contains(".bat"));
        assert!(create(&shared, d.join("go.desktop").to_str().unwrap(), "x").is_err());
        assert!(create(&shared, d.join(".config").join("autostart").join("a.txt").to_str().unwrap(), "x").is_err());
        assert!(create(&shared, d.join("passwords.txt").to_str().unwrap(), "x").is_err());
        // Written as text, the way the model sends it (Path::join would already resolve ".." on Windows).
        assert!(create(&shared, &format!("{}/../escape.txt", d.display()), "x").unwrap_err().contains(".."));
        assert!(create(&shared, &format!("{}\\..\\escape.txt", d.display()), "x").unwrap_err().contains(".."));
        assert!(create(&shared, "relative.txt", "x").is_err());
        assert!(readable(&shared, "/etc/hostname").is_err() || home().map_or(false, |h| Path::new("/etc").starts_with(h)));
    }
}
