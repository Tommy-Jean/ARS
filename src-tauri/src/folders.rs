//! Read-only access to the folders Tommy picked in Settings, and nothing else.
//!
//! - Folders are added only through the native folder picker (a person has to click),
//!   never from a path the webview or the model typed.
//! - The list is kept in Windows Credential Manager, out of the webview's reach.
//! - Every path is resolved (symlinks and `..` included) and must land inside a shared folder.
//! - Nothing here writes, renames or deletes; files that look like secrets are refused.
//! This is the only Rust file allowed to touch the file system (`npm run check:no-fs`).

use std::io::Read;
use std::path::{Path, PathBuf};

pub const MAX_FOLDERS: usize = 12;
const MAX_ENTRIES: usize = 200;
const MAX_READ: u64 = 200_000;

pub fn parse_roots(saved: Option<String>) -> Vec<PathBuf> {
    saved
        .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
        .unwrap_or_default()
        .into_iter()
        .map(PathBuf::from)
        .collect()
}

/// A path as people read it (Windows' `\\?\` long-path prefix removed).
pub fn pretty(p: &Path) -> String {
    let s = p.display().to_string();
    s.strip_prefix(r"\\?\").map(str::to_owned).unwrap_or(s)
}

pub fn roots_json(roots: &[PathBuf]) -> String {
    serde_json::to_string(&roots.iter().map(|p| p.display().to_string()).collect::<Vec<_>>()).unwrap_or_else(|_| "[]".into())
}

/// Add a folder the person picked. Returns false if it was already there.
pub fn add_root(roots: &mut Vec<PathBuf>, picked: &Path) -> Result<bool, String> {
    let c = std::fs::canonicalize(picked).map_err(|_| "That folder can't be opened.".to_string())?;
    if !c.is_dir() {
        return Err("Pick a folder, not a file.".into());
    }
    if roots.iter().any(|r| r == &c) {
        return Ok(false);
    }
    if roots.len() >= MAX_FOLDERS {
        return Err(format!("ARS can share at most {MAX_FOLDERS} folders. Remove one first."));
    }
    roots.push(c);
    Ok(true)
}

pub fn secretish(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n == ".env"
        || n.starts_with(".env.")
        || n.starts_with("id_rsa")
        || n.starts_with("id_ed25519")
        || n.contains("credential")
        || n.contains("password")
        || n.contains("secret")
        || [".pem", ".key", ".pfx", ".p12", ".kdbx", ".keychain", ".ppk", ".wallet"].iter().any(|e| n.ends_with(e))
}

/// Resolve `raw` (absolute, or relative to a shared folder) to a real path inside a shared folder.
pub fn resolve(roots: &[PathBuf], raw: &str) -> Result<PathBuf, String> {
    let outside = || "That isn't inside a folder you shared with ARS in Settings.".to_string();
    if roots.is_empty() {
        return Err("No folders are shared with ARS. Add one in Settings.".into());
    }
    let raw = raw.trim();
    let candidates: Vec<PathBuf> = if Path::new(raw).is_absolute() {
        vec![PathBuf::from(raw)]
    } else {
        roots.iter().map(|r| r.join(raw)).collect()
    };
    for cand in candidates {
        let Ok(real) = std::fs::canonicalize(&cand) else { continue };
        for root in roots {
            if let Ok(root) = std::fs::canonicalize(root) {
                if real.starts_with(&root) {
                    if real.components().any(|c| secretish(&c.as_os_str().to_string_lossy())) {
                        return Err("ARS doesn't read files that look like passwords or keys.".into());
                    }
                    return Ok(real);
                }
            }
        }
        return Err(outside());
    }
    Err("That path doesn't exist in your shared folders.".into())
}

fn size(n: u64) -> String {
    match n {
        n if n >= 1 << 20 => format!("{:.1} MB", n as f64 / (1u64 << 20) as f64),
        n if n >= 1 << 10 => format!("{} KB", n >> 10),
        n => format!("{n} B"),
    }
}

/// What's in a shared folder: sub-folders first, then files with their sizes.
pub fn list(roots: &[PathBuf], raw: &str) -> Result<String, String> {
    list_path(&resolve(roots, raw)?)
}

/// What's in a folder that was already checked (see `resolve`, or computer.rs).
pub fn list_path(dir: &Path) -> Result<String, String> {
    let dir = dir.to_path_buf();
    if !dir.is_dir() {
        return Err("That's a file, not a folder. Use READ for files.".into());
    }
    let mut entries: Vec<(bool, String, u64)> = std::fs::read_dir(&dir)
        .map_err(|_| "That folder can't be read.".to_string())?
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            let meta = e.metadata().ok()?;
            Some((meta.is_dir(), name, meta.len()))
        })
        .collect();
    entries.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.to_lowercase().cmp(&b.1.to_lowercase())));
    let total = entries.len();
    let mut out = format!("{} ({} items)\n", pretty(&dir), total);
    for (is_dir, name, len) in entries.iter().take(MAX_ENTRIES) {
        if *is_dir {
            out.push_str(&format!("{name}/\n"));
        } else {
            out.push_str(&format!("{name} ({})\n", size(*len)));
        }
    }
    if total > MAX_ENTRIES {
        out.push_str(&format!("…and {} more\n", total - MAX_ENTRIES));
    }
    Ok(out)
}

/// A text file from a shared folder, up to 200 KB.
pub fn read(roots: &[PathBuf], raw: &str) -> Result<String, String> {
    read_path(&resolve(roots, raw)?)
}

/// A text file that was already checked (see `resolve`, or computer.rs), up to 200 KB.
pub fn read_path(path: &Path) -> Result<String, String> {
    if !path.is_file() {
        return Err("That's a folder, not a file. Use LIST for folders.".into());
    }
    let len = path.metadata().map(|m| m.len()).unwrap_or(0);
    let mut bytes = Vec::new();
    std::fs::File::open(&path)
        .map_err(|_| "That file can't be opened.".to_string())?
        .take(MAX_READ)
        .read_to_end(&mut bytes)
        .map_err(|_| "That file can't be read.".to_string())?;
    if bytes.iter().take(8192).any(|&b| b == 0) {
        return Err("That looks like a binary file (not text), so ARS can't read it.".into());
    }
    let mut text = String::from_utf8_lossy(&bytes).to_string();
    if len > MAX_READ {
        text.push_str(&format!("\n[…truncated: showing the first {} of {}]", size(MAX_READ), size(len)));
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ars-folders-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("sub")).unwrap();
        std::fs::write(d.join("notes.txt"), "hello ARS").unwrap();
        std::fs::write(d.join("sub").join("a.md"), "# A").unwrap();
        std::fs::write(d.join(".env"), "TOKEN=x").unwrap();
        std::fs::write(d.join("pic.bin"), [0u8, 1, 2, 0]).unwrap();
        d
    }

    #[test]
    fn reads_and_lists_inside_shared_folders_only() {
        let d = tmp("inside");
        let mut roots = Vec::new();
        assert!(add_root(&mut roots, &d).unwrap());
        assert!(!add_root(&mut roots, &d).unwrap());
        assert_eq!(read(&roots, d.join("notes.txt").to_str().unwrap()).unwrap(), "hello ARS");
        assert_eq!(read(&roots, "sub/a.md").unwrap(), "# A");
        let l = list(&roots, d.to_str().unwrap()).unwrap();
        assert!(l.contains("sub/") && l.contains("notes.txt (9 B)"));
        assert!(l.find("sub/").unwrap() < l.find("notes.txt").unwrap());
    }

    #[test]
    fn refuses_escapes_secrets_binaries_and_unshared_places() {
        let d = tmp("escape");
        let roots = vec![std::fs::canonicalize(d.join("sub")).unwrap()];
        assert!(read(&roots, "../notes.txt").is_err());
        assert!(read(&roots, d.join("notes.txt").to_str().unwrap()).is_err());
        let all = vec![std::fs::canonicalize(&d).unwrap()];
        assert!(read(&all, ".env").unwrap_err().contains("passwords"));
        assert!(read(&all, "pic.bin").unwrap_err().contains("binary"));
        assert!(read(&[], "notes.txt").is_err());
        assert!(list(&all, "notes.txt").is_err());
    }

    #[test]
    fn saved_list_roundtrips() {
        let roots = vec![PathBuf::from("C:\\Users\\Tommy\\Notes")];
        assert_eq!(parse_roots(Some(roots_json(&roots))), roots);
        assert!(parse_roots(Some("junk".into())).is_empty());
        assert!(parse_roots(None).is_empty());
    }
}
