mod ask;
mod secret;

use base64::Engine;
use image::{imageops::FilterType, DynamicImage, ImageEncoder};
use tauri::Emitter;
use tauri::State;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

type Store = Box<dyn secret::SecretStore>;

const MAX_EDGE: u32 = 1568;

/// Capture the primary monitor, downscale to what the model can use, return base64 JPEG.
#[tauri::command]
fn capture_screen() -> Result<String, String> {
    let monitors = xcap::Monitor::all().map_err(|e| e.to_string())?;
    // Primary display only: never sweep up other screens.
    let monitor = monitors
        .iter()
        .find(|m| m.is_primary().unwrap_or(false))
        .or_else(|| monitors.first())
        .ok_or("no monitor found")?;
    let rgba = monitor.capture_image().map_err(|e| e.to_string())?;
    let mut img = DynamicImage::ImageRgba8(rgba);
    let longest = img.width().max(img.height());
    if longest > MAX_EDGE {
        let scale = MAX_EDGE as f32 / longest as f32;
        img = img.resize(
            (img.width() as f32 * scale) as u32,
            (img.height() as f32 * scale) as u32,
            FilterType::Triangle,
        );
    }
    let rgb = img.to_rgb8();
    let mut jpeg = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 80)
        .write_image(rgb.as_raw(), rgb.width(), rgb.height(), image::ExtendedColorType::Rgb8)
        .map_err(|e| e.to_string())?;
    Ok(base64::engine::general_purpose::STANDARD.encode(jpeg))
}

/// Is a key saved? The key itself is never returned to the webview.
#[tauri::command]
fn has_api_key(store: State<Store>) -> Result<bool, String> {
    Ok(store.inner().get()?.is_some())
}

#[tauri::command]
fn set_api_key(store: State<Store>, key: String) -> Result<(), String> {
    let key = secret::validate_key(&key)?;
    store.inner().set(&key)
}

#[tauri::command]
fn clear_api_key(store: State<Store>) -> Result<(), String> {
    store.inner().delete()
}

/// Send a Messages API request body to Claude using the stored key.
/// Returns the raw JSON response text. The URL and key are fixed in Rust.
#[tauri::command]
async fn ask_claude(store: State<'_, Store>, body: serde_json::Value) -> Result<String, String> {
    let key = store
        .inner()
        .get()?
        .ok_or_else(|| "Add your Anthropic API key in Settings first.".to_string())?;
    ask::call(&key, &body).await
}

/// ARS never needs to load anything but its own bundled UI. Blocking every other
/// navigation (notably `file:` URLs such as file:///D:/) means the webview can't be
/// pointed at the local filesystem on any drive.
fn navigation_allowed(url: &tauri::Url) -> bool {
    match url.scheme() {
        "tauri" | "about" | "data" | "blob" => true,
        "http" | "https" => matches!(url.host_str(), Some("tauri.localhost") | Some("localhost")),
        _ => false,
    }
}

pub fn run() {
    tauri::Builder::default()
        .manage(secret::default_store())
        .plugin(
            tauri::plugin::Builder::<tauri::Wry, ()>::new("nav-lock")
                .on_navigation(|_webview, url| navigation_allowed(url))
                .build(),
        )
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        let _ = app.emit("ars-hotkey", ());
                    }
                })
                .build(),
        )
        .setup(|app| {
            // Ctrl+Alt+Space toggles listening, even when ARS isn't focused.
            // Another app may already own it (e.g. a quick-entry hotkey). That must not
            // stop ARS from starting: run without the global hotkey instead.
            if let Err(e) = app.global_shortcut().register(Shortcut::new(
                Some(Modifiers::CONTROL | Modifiers::ALT),
                Code::Space,
            )) {
                eprintln!("ARS: couldn't register Ctrl+Alt+Space ({e}); global hotkey disabled.");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![capture_screen, has_api_key, set_api_key, clear_api_key, ask_claude])
        .run(tauri::generate_context!())
        .expect("error while running ARS");
}

#[cfg(test)]
mod tests {
    use super::navigation_allowed;

    fn ok(u: &str) -> bool {
        navigation_allowed(&u.parse().unwrap())
    }

    #[test]
    fn blocks_local_files_on_any_drive() {
        for u in ["file:///C:/Users/x/a.txt", "file:///D:/secret", "file://server/share/x", "ftp://host/x"] {
            assert!(!ok(u), "{u} should be blocked");
        }
    }

    #[test]
    fn blocks_remote_sites() {
        assert!(!ok("https://example.com/"));
        assert!(!ok("http://localhost.evil.test/"));
    }

    #[test]
    fn allows_own_ui() {
        for u in ["tauri://localhost/", "http://tauri.localhost/", "http://localhost:1420/", "about:blank"] {
            assert!(ok(u), "{u} should be allowed");
        }
    }
}
