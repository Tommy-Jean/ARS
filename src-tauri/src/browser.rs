//! Opens a web page in Firefox (or in the default browser when Firefox isn't installed).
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

#[cfg(windows)]
pub fn open(raw: &str) -> Result<(), String> {
    use std::path::PathBuf;
    use std::process::Command;
    let url = check_url(raw)?;
    let mut firefox: Vec<PathBuf> = vec![
        PathBuf::from(r"C:\Program Files\Mozilla Firefox\firefox.exe"),
        PathBuf::from(r"C:\Program Files (x86)\Mozilla Firefox\firefox.exe"),
    ];
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        firefox.push(PathBuf::from(local).join(r"Mozilla Firefox\firefox.exe"));
    }
    if let Some(exe) = firefox.into_iter().find(|p| p.is_file()) {
        return Command::new(exe)
            .arg("-new-tab")
            .arg(&url)
            .spawn()
            .map(|_| ())
            .map_err(|_| "Couldn't start Firefox.".to_string());
    }
    // No Firefox: the Windows default browser.
    Command::new("explorer.exe").arg(&url).spawn().map(|_| ()).map_err(|_| "Couldn't open the browser.".to_string())
}

#[cfg(not(windows))]
pub fn open(raw: &str) -> Result<(), String> {
    check_url(raw)?;
    Err("Opening web pages is only supported on Windows.".into())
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
