mod ask;
mod secret;
mod sse;
mod tts;
mod watch;

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine;
use image::{imageops::FilterType, DynamicImage, ImageEncoder};
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, State};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

type Store = Box<dyn secret::SecretStore>;

/// Frames are small on purpose: big enough to read a screen, small enough to stay fast.
const FRAME_EDGE: u32 = 1280;
const FRAME_QUALITY: u8 = 70;
const FRAME_EVERY: Duration = Duration::from_millis(1000);
const BAR_WIDTH: f64 = 150.0;
/// Speech can start without a click (after "Hey ARS"). Same value as tauri.conf.json.
const BROWSER_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required";
const DETAIL_W: f64 = 680.0;
const DETAIL_H: f64 = 450.0;

/// Where ARS's own windows are (physical pixels, desktop coordinates), so they can be
/// blanked out of its screen frames. ARS stays visible to your recordings and screen
/// shares; it just doesn't look at itself.
fn own_window_rects(app: &AppHandle) -> Vec<(i32, i32, u32, u32)> {
    app.webview_windows()
        .values()
        .filter(|w| w.is_visible().unwrap_or(false))
        .filter_map(|w| {
            let p = w.outer_position().ok()?;
            let s = w.outer_size().ok()?;
            Some((p.x, p.y, s.width, s.height))
        })
        .collect()
}

/// Capture the primary display as a downscaled JPEG, with `hide` rectangles blanked out.
fn grab_jpeg(max_edge: u32, quality: u8, hide: &[(i32, i32, u32, u32)]) -> Result<Vec<u8>, String> {
    let monitors = xcap::Monitor::all().map_err(|e| e.to_string())?;
    // Primary display only: never sweep up other screens.
    let monitor = monitors
        .iter()
        .find(|m| m.is_primary().unwrap_or(false))
        .or_else(|| monitors.first())
        .ok_or("no monitor found")?;
    let mut rgba = monitor.capture_image().map_err(|e| e.to_string())?;
    let mon = (
        monitor.x().unwrap_or(0),
        monitor.y().unwrap_or(0),
        rgba.width(),
        rgba.height(),
    );
    for &r in hide {
        if let Some((x, y, w, h)) = watch::clip_rect(r, mon) {
            for py in y..y + h {
                for px in x..x + w {
                    rgba.put_pixel(px, py, image::Rgba([16, 12, 10, 255]));
                }
            }
        }
    }
    let mut img = DynamicImage::ImageRgba8(rgba);
    let longest = img.width().max(img.height());
    if longest > max_edge {
        let scale = max_edge as f32 / longest as f32;
        img = img.resize(
            (img.width() as f32 * scale) as u32,
            (img.height() as f32 * scale) as u32,
            FilterType::Triangle,
        );
    }
    let rgb = img.to_rgb8();
    let mut jpeg = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, quality)
        .write_image(rgb.as_raw(), rgb.width(), rgb.height(), image::ExtendedColorType::Rgb8)
        .map_err(|e| e.to_string())?;
    Ok(jpeg)
}

// --- screen watching ----------------------------------------------------------

struct Watch {
    on: Arc<AtomicBool>,
    ring: Arc<Mutex<watch::FrameRing>>,
    epoch: Instant,
}

impl Watch {
    fn now_ms(&self) -> u64 {
        self.epoch.elapsed().as_millis() as u64
    }
}

/// Start watching the primary display: one frame per second into a small in-memory buffer.
#[tauri::command]
fn start_watch(app: AppHandle, w: State<Watch>) -> Result<(), String> {
    if w.on.swap(true, Ordering::SeqCst) {
        return Ok(()); // already watching
    }
    w.ring.lock().map_err(|_| "watch buffer unavailable")?.clear();
    let (on, ring, epoch) = (w.on.clone(), w.ring.clone(), w.epoch);
    std::thread::spawn(move || {
        let mut failures = 0;
        while on.load(Ordering::SeqCst) {
            let started = Instant::now();
            match grab_jpeg(FRAME_EDGE, FRAME_QUALITY, &own_window_rects(&app)) {
                Ok(jpeg) => {
                    failures = 0;
                    let frame = watch::Frame {
                        at_ms: epoch.elapsed().as_millis() as u64,
                        jpeg_b64: base64::engine::general_purpose::STANDARD.encode(jpeg),
                    };
                    if let Ok(mut r) = ring.lock() {
                        r.push(frame);
                    }
                }
                Err(e) => {
                    failures += 1;
                    if failures == 3 {
                        on.store(false, Ordering::SeqCst);
                        let _ = app.emit("ars-watch", format!("Screen watching stopped: {e}"));
                        break;
                    }
                }
            }
            if let Some(rest) = FRAME_EVERY.checked_sub(started.elapsed()) {
                std::thread::sleep(rest);
            }
        }
    });
    Ok(())
}

/// Stop watching and forget every frame.
#[tauri::command]
fn stop_watch(w: State<Watch>) {
    w.on.store(false, Ordering::SeqCst);
    if let Ok(mut r) = w.ring.lock() {
        r.clear();
    }
}

// --- API key ------------------------------------------------------------------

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

// --- asking -------------------------------------------------------------------

/// Bumped by every new question and by cancel: a stream stops once it isn't the latest.
struct AskGen(Arc<AtomicU64>);

#[derive(Clone, Serialize)]
#[serde(tag = "t", rename_all = "lowercase")]
enum AskEvent {
    Text { s: String },
    Thinking,
    Done,
}

/// Stream an answer from Claude using the stored key. With `frames`, the recent screen
/// frames are attached to the question here in Rust; they never pass through the webview.
#[tauri::command]
async fn ask_stream(
    store: State<'_, Store>,
    w: State<'_, Watch>,
    gen: State<'_, AskGen>,
    mut body: serde_json::Value,
    frames: bool,
    on_event: Channel<AskEvent>,
) -> Result<(), String> {
    let counter = gen.0.clone();
    let mine = counter.fetch_add(1, Ordering::SeqCst) + 1;
    let key = store
        .inner()
        .get()?
        .ok_or_else(|| "Add your Anthropic API key in Settings first.".to_string())?;
    if frames {
        let picked = w.ring.lock().map_err(|_| "watch buffer unavailable")?.select(w.now_ms());
        watch::attach_frames(&mut body, &picked)?;
    }
    let mut thinking_sent = false;
    ask::stream(
        &key,
        &body,
        || counter.load(Ordering::SeqCst) != mine,
        |d| {
            let _ = match d {
                sse::Delta::Text(s) => on_event.send(AskEvent::Text { s }),
                sse::Delta::Thinking if !thinking_sent => {
                    thinking_sent = true;
                    on_event.send(AskEvent::Thinking)
                }
                sse::Delta::Stop => on_event.send(AskEvent::Done),
                _ => Ok(()),
            };
        },
    )
    .await
}

#[tauri::command]
fn cancel_ask(gen: State<AskGen>) {
    gen.0.fetch_add(1, Ordering::SeqCst);
}

// --- windows ------------------------------------------------------------------

/// Show the drawing board (top right of the primary display) without stealing focus.
#[tauri::command]
fn show_board(app: AppHandle) -> Result<(), String> {
    let board = app.get_webview_window("board").ok_or("board window missing")?;
    if !board.is_visible().unwrap_or(false) {
        if let Ok(Some(m)) = board.primary_monitor() {
            let scale = m.scale_factor();
            let size = board.outer_size().map_err(|e| e.to_string())?;
            let x = m.position().x + m.size().width as i32 - size.width as i32 - (24.0 * scale) as i32;
            let y = m.position().y + (110.0 * scale) as i32;
            let _ = board.set_position(PhysicalPosition::new(x, y));
        }
        board.show().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Hide every explanation box.
#[tauri::command]
fn hide_board(app: AppHandle) -> Result<(), String> {
    for label in ["board", "board-2", "board-3"] {
        if let Some(b) = app.get_webview_window(label) {
            b.hide().map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// The orb window is exactly as big as what it shows (orb, bubble, settings), so it
/// never blocks clicks on the apps behind it.
#[tauri::command]
fn set_bar_size(app: AppHandle, width: f64, height: f64) -> Result<(), String> {
    let bar = app.get_webview_window("main").ok_or("main window missing")?;
    bar.set_size(LogicalSize::new(width.clamp(80.0, 900.0), height.clamp(80.0, 900.0)))
        .map_err(|e| e.to_string())
}

/// Show explanation box `n`. Box 1 is the main explanation (top right). Boxes 2 and 3 hold
/// zoomed-in sub-concepts: created on first use, smaller, stacked to the left of box 1.
#[tauri::command]
fn open_board(app: AppHandle, n: u8) -> Result<String, String> {
    if n <= 1 {
        show_board(app)?;
        return Ok("board".into());
    }
    let n = n.min(3);
    let label = format!("board-{n}");
    let first = app.get_webview_window("board").ok_or("board window missing")?;
    let win = match app.get_webview_window(&label) {
        Some(w) => w,
        None => tauri::WebviewWindowBuilder::new(&app, &label, tauri::WebviewUrl::App("board.html".into()))
            .title(format!("ARS board {n}"))
            .inner_size(DETAIL_W, DETAIL_H)
            .min_inner_size(420.0, 280.0)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .focused(false)
            .visible(false)
            .disable_drag_drop_handler()
            // Must match the other windows (see tauri.conf.json): one shared WebView2 environment.
            .additional_browser_args(BROWSER_ARGS)
            .build()
            .map_err(|e| e.to_string())?,
    };
    if !win.is_visible().unwrap_or(false) {
        if !first.is_visible().unwrap_or(false) {
            show_board(app.clone())?;
        }
        if let (Ok(p), Ok(s)) = (first.outer_position(), win.outer_size()) {
            let k = first.scale_factor().unwrap_or(1.0);
            let gap = (16.0 * k) as i32;
            let y = if n == 2 { p.y } else { p.y + s.height as i32 + gap };
            let _ = win.set_position(PhysicalPosition::new((p.x - s.width as i32 - gap).max(0), y));
        }
        win.show().map_err(|e| e.to_string())?;
    }
    Ok(label)
}

/// Quit for sure: hide every window at once, ask Tauri to exit cleanly, and if anything
/// (a model thread, a stuck window) holds the process up, end it after 1.5 s anyway.
fn quit(app: &AppHandle) {
    for w in app.webview_windows().values() {
        let _ = w.hide();
    }
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_millis(1500));
        std::process::exit(0);
    });
    app.exit(0);
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    quit(&app);
}

/// Hide explanation boxes 2 and 3 (a new topic starts in box 1 only).
#[tauri::command]
fn hide_extra_boards(app: AppHandle) {
    for label in ["board-2", "board-3"] {
        if let Some(b) = app.get_webview_window(label) {
            let _ = b.hide();
        }
    }
}

/// The tray icon: always a way to show/hide ARS or quit it.
fn add_tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::TrayIconBuilder;
    let toggle = MenuItem::with_id(app, "toggle", "Show / hide ARS", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit ARS", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&toggle, &quit_item])?;
    let mut tray = TrayIconBuilder::with_id("ars")
        .tooltip("ARS")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, e| match e.id.as_ref() {
            "quit" => quit(app),
            "toggle" => {
                if let Some(w) = app.get_webview_window("main") {
                    if w.is_visible().unwrap_or(true) {
                        let _ = w.hide();
                    } else {
                        let _ = w.show();
                    }
                }
            }
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

// --- natural voice (native) ---------------------------------------------------------------

/// Is the natural voice compiled into this build?
#[tauri::command]
fn tts_available() -> bool {
    tts::Tts::available()
}

/// Load the voice model and warm it up. Returns how long that took (ms).
#[tauri::command]
async fn tts_warm(t: State<'_, Arc<tts::Tts>>) -> Result<u64, String> {
    let t = t.inner().clone();
    tauri::async_runtime::spawn_blocking(move || t.warm()).await.map_err(|e| e.to_string())?
}

/// Token ids + voice style + speed -> raw little-endian f32 samples at 24 kHz.
#[tauri::command]
async fn tts_run(
    t: State<'_, Arc<tts::Tts>>,
    ids: Vec<i64>,
    style: Vec<f32>,
    speed: f32,
) -> Result<tauri::ipc::Response, String> {
    let t = t.inner().clone();
    let pcm = tauri::async_runtime::spawn_blocking(move || t.run(&ids, &style, speed))
        .await
        .map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(tts::to_bytes(&pcm)))
}

/// CI starts the app with ARS_SELFTEST=1 to measure model loading inside the real window.
#[tauri::command]
fn selftest_mode() -> bool {
    std::env::var("ARS_SELFTEST").is_ok_and(|v| v == "1")
}

#[tauri::command]
fn selftest_report(app: AppHandle, text: String) {
    if selftest_mode() {
        // The window then presses its own ✕, the same path as a user quitting; CI checks
        // that the app actually ends (and doesn't sit there until the timeout).
        println!("=== ARS SELFTEST ===\n{text}\n=== END ===");
        let _ = app;
    }
}

fn place_bar(app: &AppHandle) {
    let Some(bar) = app.get_webview_window("main") else { return };
    if let Ok(Some(m)) = bar.primary_monitor() {
        let scale = m.scale_factor();
        let width = (BAR_WIDTH * scale) as i32;
        let x = m.position().x + (m.size().width as i32 - width) / 2;
        let y = m.position().y + (18.0 * scale) as i32;
        let _ = bar.set_position(PhysicalPosition::new(x, y));
    }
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
        .manage(Watch {
            on: Arc::new(AtomicBool::new(false)),
            ring: Arc::new(Mutex::new(watch::FrameRing::new(watch::RING_CAP))),
            epoch: Instant::now(),
        })
        .manage(AskGen(Arc::new(AtomicU64::new(0))))
        .manage(Arc::new(tts::Tts::default()))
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
            place_bar(app.handle());
            if let Err(e) = add_tray(app) {
                eprintln!("ARS: couldn't add the tray icon ({e})");
            }
            tauri::async_runtime::spawn(ask::warm_up());
            // Ctrl+Alt+A starts talking, even when ARS isn't focused. Another app may
            // already own it: that must not stop ARS from starting.
            if let Err(e) = app.global_shortcut().register(Shortcut::new(
                Some(Modifiers::CONTROL | Modifiers::ALT),
                Code::KeyA,
            )) {
                eprintln!("ARS: couldn't register Ctrl+Alt+A ({e}); global hotkey disabled.");
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the bar quits ARS, even though the board window still exists (hidden).
            if window.label() == "main" {
                if let tauri::WindowEvent::Destroyed = event {
                    quit(window.app_handle());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            has_api_key,
            set_api_key,
            clear_api_key,
            ask_stream,
            cancel_ask,
            start_watch,
            stop_watch,
            show_board,
            open_board,
            hide_board,
            set_bar_size,
            quit_app,
            hide_extra_boards,
            selftest_mode,
            selftest_report,
            tts_available,
            tts_warm,
            tts_run
        ])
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
