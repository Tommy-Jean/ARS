//! Opens a web page in the person's default browser (Windows or Linux).
//! Only http(s) addresses without credentials, passed as a single argument (no shell).
//! This is the only Rust file allowed to start another program (`npm run check:no-fs`).

/// Check and normalise an address: http or https, a real host name, no user:password.
pub fn check_url(raw: &str) -> Result<String, String> {
    let bad = || "That isn't a web address ARS can open.".to_string();
    let u = tauri::Url::parse(raw.trim()).map_err(|_| bad())?;
    let host = u.host_str().unwrap_or("");
    if !matches!(u.scheme(), "https" | "http") || !u.username().is_empty() || u.password().is_some() || !host.contains('.') {
        return Err(bad());
    }
    Ok(u.to_string())
}

/// Open the page in the person's default browser, whichever it is.
#[cfg(windows)]
pub fn open(raw: &str) -> Result<(), String> {
    let url = check_url(raw)?;
    // explorer.exe hands an http(s) address to the default browser.
    std::process::Command::new("explorer.exe")
        .arg(&url)
        .spawn()
        .map(|_| ())
        .map_err(|_| "Couldn't open your browser.".to_string())
}

#[cfg(target_os = "linux")]
pub fn open(raw: &str) -> Result<(), String> {
    let url = check_url(raw)?;
    // xdg-open hands it to the desktop's default browser.
    std::process::Command::new("xdg-open")
        .arg(&url)
        .spawn()
        .map(|_| ())
        .map_err(|_| "Couldn't open your browser (xdg-open is missing).".to_string())
}

/// Show ARS's own test-logs folder in the file manager. The path is made in Rust
/// (testlog::root), never taken from the webview.
#[cfg(any(windows, target_os = "linux"))]
pub fn open_logs_folder(dir: &std::path::Path) -> Result<(), String> {
    let program = if cfg!(windows) { "explorer.exe" } else { "xdg-open" };
    #[cfg(windows)]
    let launch = std::process::Command::new("explorer.exe").arg(dir).spawn();
    #[cfg(target_os = "linux")]
    let launch = std::process::Command::new("xdg-open").arg(dir).spawn();
    launch.map(|_| ()).map_err(|_| format!("Couldn't open the folder ({program})."))
}

#[cfg(not(any(windows, target_os = "linux")))]
pub fn open_logs_folder(_dir: &std::path::Path) -> Result<(), String> {
    Err("Opening folders isn't supported on this system.".into())
}

#[cfg(not(any(windows, target_os = "linux")))]
pub fn open(raw: &str) -> Result<(), String> {
    check_url(raw)?;
    Err("Opening web pages isn't supported on this system.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_plain_web_addresses() {
        assert_eq!(check_url("https://en.wikipedia.org/wiki/Jet_engine").unwrap(), "https://en.wikipedia.org/wiki/Jet_engine");
        assert!(check_url("http://example.com").is_ok());
        for bad in ["file:///C:/Windows/system32", "javascript:alert(1)", "https://user:pw@example.com", "ms-settings:", "https://localhost/x", "C:\\x.exe", "\"https://a.com\" --flag"] {
            assert!(check_url(bad).is_err(), "{bad}");
        }
    }
}
