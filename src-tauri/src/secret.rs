//! Where the OpenAI API key lives.
//!
//! On Windows the key is kept in Credential Manager, under the current Windows
//! user. It is only ever read by Rust code in this process and is never sent to
//! the webview. On other platforms (development only) an in-memory store is used
//! and nothing is persisted.

use std::sync::Mutex;

pub trait SecretStore: Send + Sync {
    fn get(&self) -> Result<Option<String>, String>;
    fn set(&self, value: &str) -> Result<(), String>;
    fn delete(&self) -> Result<(), String>;
}

/// Non-persistent store: used for tests and for non-Windows development builds.
#[cfg_attr(windows, allow(dead_code))]
#[derive(Default)]
pub struct MemStore(Mutex<Option<String>>);

impl SecretStore for MemStore {
    fn get(&self) -> Result<Option<String>, String> {
        Ok(self.0.lock().map_err(|_| "key store is unavailable")?.clone())
    }
    fn set(&self, value: &str) -> Result<(), String> {
        *self.0.lock().map_err(|_| "key store is unavailable")? = Some(value.to_string());
        Ok(())
    }
    fn delete(&self) -> Result<(), String> {
        *self.0.lock().map_err(|_| "key store is unavailable")? = None;
        Ok(())
    }
}

#[cfg(windows)]
pub struct WinStore;

#[cfg(windows)]
impl WinStore {
    fn entry() -> Result<keyring::Entry, String> {
        keyring::Entry::new("ARS", "openai-api-key")
            .map_err(|e| format!("Couldn't open Windows Credential Manager: {e}"))
    }
}

#[cfg(windows)]
impl SecretStore for WinStore {
    fn get(&self) -> Result<Option<String>, String> {
        match Self::entry()?.get_password() {
            Ok(p) => Ok(Some(p)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(format!("Couldn't read the key from Credential Manager: {e}")),
        }
    }
    fn set(&self, value: &str) -> Result<(), String> {
        Self::entry()?
            .set_password(value)
            .map_err(|e| format!("Couldn't save the key to Credential Manager: {e}"))
    }
    fn delete(&self) -> Result<(), String> {
        match Self::entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("Couldn't remove the key from Credential Manager: {e}")),
        }
    }
}

pub fn default_store() -> Box<dyn SecretStore> {
    #[cfg(windows)]
    {
        Box::new(WinStore)
    }
    #[cfg(not(windows))]
    {
        Box::new(MemStore::default())
    }
}

/// Trim and sanity-check a key before it is stored or put in a header.
/// Error text never contains the key itself.
pub fn validate_key(raw: &str) -> Result<String, String> {
    let key = raw.trim();
    if key.is_empty() {
        return Err("The API key is empty.".into());
    }
    if key.len() > 512 {
        return Err("That doesn't look like an API key (too long).".into());
    }
    if !key.chars().all(|c| c.is_ascii_graphic()) {
        return Err("That doesn't look like an API key (it contains spaces or unusual characters).".into());
    }
    if !key.starts_with("sk-") || key.starts_with("sk-ant-") {
        return Err("Enter an OpenAI API key (not a Claude key).".into());
    }
    Ok(key.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_trims_and_accepts_normal_keys() {
        assert_eq!(validate_key("  sk-proj-abc_123-XYZ \n").unwrap(), "sk-proj-abc_123-XYZ");
    }

    #[test]
    fn validate_rejects_empty_and_whitespace() {
        assert!(validate_key("").is_err());
        assert!(validate_key("  \t\n ").is_err());
    }

    #[test]
    fn validate_rejects_header_injection_and_control_chars() {
        assert!(validate_key("sk-ant-abc\r\nx-evil: 1").is_err());
        assert!(validate_key("sk-proj abc").is_err());
        assert!(validate_key("sk-proj-\u{0}abc").is_err());
        assert!(validate_key("sk-proj-é").is_err());
    }

    #[test]
    fn validate_rejects_huge_input() {
        assert!(validate_key(&"a".repeat(513)).is_err());
        assert!(validate_key(&format!("sk-{}", "a".repeat(509))).is_ok());
        assert!(validate_key("sk-ant-example").is_err());
    }

    #[test]
    fn validate_errors_never_echo_the_key() {
        let secret = "sk-proj-SECRET\r\nboom";
        let msg = validate_key(secret).unwrap_err();
        assert!(!msg.contains("SECRET"));
    }

    #[test]
    fn mem_store_roundtrip() {
        let s = MemStore::default();
        assert_eq!(s.get().unwrap(), None);
        s.set("k1").unwrap();
        assert_eq!(s.get().unwrap().as_deref(), Some("k1"));
        s.set("k2").unwrap();
        assert_eq!(s.get().unwrap().as_deref(), Some("k2"));
        s.delete().unwrap();
        assert_eq!(s.get().unwrap(), None);
        s.delete().unwrap(); // deleting twice is fine
    }
}
