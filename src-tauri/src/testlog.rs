//! Test logs (Tommy, 2026-12-19): every run of ARS writes a detailed log of each attempt to a
//! folder of its own, so after a test he can hand the folder over instead of explaining what
//! went wrong. One folder per run, in `<home>/ARS-logs/<date>_<time>/`:
//!   log.txt          everything that happened, with times (questions, what ARS heard, the
//!                    model's raw answer, drawings, windows, listening, errors, timings)
//!   NNN-window-N.png what each window showed at the end of an answer
//!   crash-*.txt      the system's crash report (Linux, /var/crash), when a part of ARS crashed
//!
//! Limits (checked by `npm run check:no-fs`): this file writes only inside the logs folder,
//! with file names it makes itself; the only other place it reads is /var/crash (crash reports,
//! text fields only). Nothing here is ever sent anywhere. API keys never reach the webview, so
//! they can't end up in a log; screen frames are never written (only ARS's own windows).

use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine;

/// A single log line can't be bigger than this; a run's log.txt stops growing at LOG_CAP.
const LINE_CAP: usize = 400_000;
const LOG_CAP: u64 = 60 * 1024 * 1024;
const IMAGE_CAP: usize = 6 * 1024 * 1024;
/// Old runs beyond this many go to the Trash (never deleted for good).
const KEEP_RUNS: usize = 40;
#[cfg(target_os = "linux")]
const CRASH_DIR: &str = "/var/crash";

struct State {
    dir: Option<PathBuf>,
    /// Lines written before the folder exists (the very first moments of a run).
    early: Vec<String>,
    /// Minutes east of UTC, from the orb's clock, so Rust's own lines show local time too.
    tz_min: i64,
    images: u32,
}
static STATE: Mutex<State> = Mutex::new(State { dir: None, early: Vec::new(), tz_min: 0, images: 0 });

/// `<home>/ARS-logs`, the same place on Windows and Linux.
pub fn root() -> Option<PathBuf> {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })?;
    Some(Path::new(&home).join("ARS-logs"))
}

/// Only letters, digits, `-` and `_`: file names come from here, never from the webview as-is.
fn safe_name(s: &str, max: usize) -> String {
    let n: String = s.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').take(max).collect();
    if n.is_empty() { "x".into() } else { n }
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// "HH:MM:SS.mmm" in local time.
fn clock(tz_min: i64) -> String {
    let ms = now_ms() + tz_min * 60_000;
    let day_ms = ms.rem_euclid(86_400_000);
    format!("{:02}:{:02}:{:02}.{:03}", day_ms / 3_600_000, day_ms / 60_000 % 60, day_ms / 1000 % 60, day_ms % 1000)
}

fn append(dir: &Path, text: &str) {
    let path = dir.join("log.txt");
    if std::fs::metadata(&path).map(|m| m.len() > LOG_CAP).unwrap_or(false) {
        return;
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = f.write_all(text.as_bytes());
    }
}

/// Start this run's folder. `name` is the local date and time from the orb, e.g. 2026-12-19_13-05-12.
pub fn start(name: &str, tz_min: i64) -> Result<String, String> {
    // The orb window reloaded (after a crash): keep writing to the same run's folder.
    if let Some(d) = current_dir() {
        note("start", "the orb window started again (reloaded) in the same run");
        return Ok(d.to_string_lossy().into_owned());
    }
    let root = root().ok_or("no home folder")?;
    let dir = root.join(safe_name(name, 40));
    std::fs::create_dir_all(&dir).map_err(|e| format!("couldn't create the logs folder: {e}"))?;
    let early = {
        let mut s = STATE.lock().unwrap_or_else(|e| e.into_inner());
        s.dir = Some(dir.clone());
        s.tz_min = tz_min.clamp(-16 * 60, 16 * 60);
        s.images = 0;
        std::mem::take(&mut s.early)
    };
    for l in early {
        append(&dir, &l);
    }
    trash_old_runs(&root);
    Ok(dir.to_string_lossy().into_owned())
}

/// Add text to this run's log (already formatted by the caller; Rust adds nothing).
pub fn write(text: &str) {
    let mut text = text.to_string();
    if text.len() > LINE_CAP {
        let mut cut = LINE_CAP;
        while !text.is_char_boundary(cut) { cut -= 1; }
        text.truncate(cut);
        text.push_str(" …(cut)\n");
    }
    if !text.ends_with('\n') { text.push('\n'); }
    let dir = {
        let mut s = STATE.lock().unwrap_or_else(|e| e.into_inner());
        match &s.dir {
            Some(d) => d.clone(),
            None => {
                if s.early.len() < 2000 { s.early.push(text); }
                return;
            }
        }
    };
    append(&dir, &text);
}

/// A line from Rust itself (crashes, window events), with the local time.
pub fn note(kind: &str, msg: &str) {
    let tz = STATE.lock().map(|s| s.tz_min).unwrap_or(0);
    write(&format!("{} [rust] {:<10} {}", clock(tz), kind, msg));
}

/// Save a picture of a window (PNG, base64 from the window's own canvas). Returns the file name.
pub fn image(label: &str, png_b64: &str) -> Result<String, String> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(png_b64.trim()).map_err(|_| "not base64")?;
    if bytes.len() > IMAGE_CAP || !bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        return Err("not a PNG, or too big".into());
    }
    let (dir, n) = {
        let mut s = STATE.lock().unwrap_or_else(|e| e.into_inner());
        let Some(d) = s.dir.clone() else { return Err("the log hasn't started".into()) };
        s.images += 1;
        if s.images > 2000 { return Err("too many pictures in one run".into()); }
        (d, s.images)
    };
    let name = format!("{:03}-{}.png", n, safe_name(label, 40));
    std::fs::write(dir.join(&name), bytes).map_err(|e| e.to_string())?;
    Ok(name)
}

pub fn current_dir() -> Option<PathBuf> {
    STATE.lock().ok().and_then(|s| s.dir.clone())
}

/// Keep the newest KEEP_RUNS runs; older ones go to the Trash.
fn trash_old_runs(root: &Path) {
    let Ok(rd) = std::fs::read_dir(root) else { return };
    let mut runs: Vec<PathBuf> = rd.filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.is_dir()).collect();
    if runs.len() <= KEEP_RUNS { return; }
    runs.sort(); // names start with the date and time
    let extra = runs.len() - KEEP_RUNS;
    let _ = trash::delete_all(&runs[..extra]);
}

// --- crash reports (Linux): the system's apport report for a part of ARS that crashed -----------

/// Fields of an apport report worth keeping: what crashed, where, and the stack.
#[cfg(target_os = "linux")]
const CRASH_FIELDS: &[&str] = &[
    "Date", "ExecutablePath", "Package", "ProblemType", "Title", "Signal", "SignalName", "SegvAnalysis", "SegvReason",
    "StacktraceTop", "Stacktrace", "StacktraceAddressSignature", "ThreadStacktrace", "ProcVersionSignature", "Uname",
    "CurrentDesktop", "DistroRelease", "Tags", "ProcCmdline",
];

/// Text fields of one apport report (base64 blobs such as the core dump are skipped).
#[cfg(target_os = "linux")]
fn crash_excerpt(path: &Path) -> std::io::Result<String> {
    let f = std::fs::File::open(path)?;
    let mut out = String::new();
    let mut keep = false;
    let mut read: u64 = 0;
    for line in std::io::BufReader::new(f).lines() {
        let line = line.unwrap_or_default();
        read += line.len() as u64 + 1;
        if read > 400 * 1024 * 1024 || out.len() > 300_000 { break; }
        if line.starts_with(' ') {
            if keep { out.push_str(&line); out.push('\n'); }
            continue;
        }
        let key = line.split(':').next().unwrap_or("");
        keep = CRASH_FIELDS.contains(&key) && !line[key.len()..].trim_start_matches(':').trim().starts_with("base64");
        if keep { out.push_str(&line); out.push('\n'); }
    }
    Ok(out)
}

/// Copy new crash reports of ARS's parts (its own program or its webview) into this run's
/// folder. `within_s`: only reports changed that recently. Already-copied ones are skipped.
#[cfg(target_os = "linux")]
pub fn collect_crashes(within_s: u64) -> usize {
    let Some(dir) = current_dir() else { return 0 };
    let Some(root) = root() else { return 0 };
    let seen_path = root.join("copied-crash-reports.txt");
    let seen = std::fs::read_to_string(&seen_path).unwrap_or_default();
    let Ok(rd) = std::fs::read_dir(CRASH_DIR) else { return 0 };
    let now = SystemTime::now();
    let mut copied = 0;
    for e in rd.filter_map(|e| e.ok()) {
        let p = e.path();
        let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
        let ours = name.ends_with(".crash") && (name.contains("WebKit") || name.contains("webkit") || name.contains("_ars.") || name.contains("_ARS"));
        if !ours { continue; }
        let Ok(meta) = e.metadata() else { continue };
        let Ok(mtime) = meta.modified() else { continue };
        if now.duration_since(mtime).map(|d| d.as_secs() > within_s).unwrap_or(true) { continue; }
        let stamp = mtime.duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let key = format!("{name} {stamp}");
        if seen.lines().any(|l| l == key) { continue; }
        match crash_excerpt(&p) {
            Ok(text) if !text.is_empty() => {
                let file = format!("crash-{stamp}-{}.txt", safe_name(name.trim_end_matches(".crash"), 60));
                let _ = std::fs::write(dir.join(&file), format!("From {}\n\n{text}", p.display()));
                let title = text.lines().find(|l| l.starts_with("Title:")).unwrap_or("Title: ?").to_string();
                note("crash", &format!("system crash report copied to {file} ({title})"));
                copied += 1;
            }
            Ok(_) => note("crash", &format!("crash report {} had no readable text fields", p.display())),
            Err(err) => note("crash", &format!("couldn't read crash report {} ({err}); it may belong to root", p.display())),
        }
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&seen_path) {
            let _ = writeln!(f, "{key}");
        }
    }
    copied
}

#[cfg(not(target_os = "linux"))]
pub fn collect_crashes(_within_s: u64) -> usize {
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_safe() {
        assert_eq!(safe_name("../../etc/passwd", 40), "etcpasswd");
        assert_eq!(safe_name("window-2", 40), "window-2");
        assert_eq!(safe_name("", 40), "x");
    }

    #[test]
    fn clock_is_well_formed() {
        let c = clock(-300);
        assert_eq!(c.len(), 12);
        assert_eq!(&c[2..3], ":");
    }
}
