mod ask;
mod browser;
mod computer;
mod folders;
mod secret;
mod sse;
mod testlog;
mod tts;
mod pocket;
mod watch;

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine;
use image::{imageops::FilterType, DynamicImage, ImageEncoder};
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, State};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

type Store = Box<dyn secret::SecretStore>;

/// One key per provider. Neither key is ever returned to the webview.
struct Keys {
    anthropic: Store,
    openai: Store,
}
impl Keys {
    fn get(&self, p: ask::Provider) -> &Store {
        match p {
            ask::Provider::Anthropic => &self.anthropic,
            ask::Provider::OpenAi => &self.openai,
        }
    }
}
fn provider_arg(id: &str) -> Result<ask::Provider, String> {
    ask::Provider::from_id(id).ok_or_else(|| "Unknown provider".to_string())
}

/// Frames are small on purpose: big enough to read a screen, small enough to stay fast.
const FRAME_EDGE: u32 = 1280;
const FRAME_QUALITY: u8 = 70;
const FRAME_EVERY: Duration = Duration::from_millis(1000);
const BAR_WIDTH: f64 = 150.0;
/// Speech can start without a click (after "Hey ARS"). Same value as tauri.conf.json.
const BROWSER_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required";
/// A box's starting size before it's placed (the real size comes from `full_size`).
const BOX_START_W: f64 = 520.0;
const BOX_START_H: f64 = 340.0;

/// Where ARS's own windows are (physical pixels, desktop coordinates), so they can be
/// blanked out of its screen frames. ARS stays visible to your recordings and screen
/// shares; it just doesn't look at itself.
fn own_window_rects(app: &AppHandle) -> Vec<(i32, i32, u32, u32)> {
    app.webview_windows()
        .values()
        .filter(|w| w.label() != "screen-overlay")
        .filter(|w| w.is_visible().unwrap_or(false))
        .filter_map(|w| {
            let p = w.outer_position().ok()?;
            let s = w.outer_size().ok()?;
            Some((p.x, p.y, s.width, s.height))
        })
        .collect()
}

/// The middle of the orb (physical pixels, desktop coordinates). ARS watches the screen
/// the orb sits on: drag the orb to another monitor and it looks at that one.
fn orb_center(app: &AppHandle) -> Option<(i32, i32)> {
    let bar = app.get_webview_window("main")?;
    let p = bar.outer_position().ok()?;
    let s = bar.outer_size().ok()?;
    Some((p.x + s.width as i32 / 2, p.y + s.height as i32 / 2))
}

/// The monitor the orb is on (falls back to the primary one).
fn orb_monitor(app: &AppHandle) -> Option<tauri::Monitor> {
    let bar = app.get_webview_window("main")?;
    if let Some((x, y)) = orb_center(app) {
        if let Ok(Some(m)) = bar.monitor_from_point(x as f64, y as f64) {
            return Some(m);
        }
    }
    bar.current_monitor().ok().flatten().or_else(|| bar.primary_monitor().ok().flatten())
}

/// Capture the display the orb is on (only that one: never other screens) as a downscaled
/// JPEG, with `hide` rectangles blanked out.
fn grab_jpeg(max_edge: u32, quality: u8, hide: &[(i32, i32, u32, u32)], at: Option<(i32, i32)>) -> Result<Vec<u8>, String> {
    let monitors = xcap::Monitor::all().map_err(|e| e.to_string())?;
    let contains = |m: &xcap::Monitor, (x, y): (i32, i32)| {
        let (mx, my) = (m.x().unwrap_or(0), m.y().unwrap_or(0));
        let (mw, mh) = (m.width().unwrap_or(0) as i32, m.height().unwrap_or(0) as i32);
        x >= mx && y >= my && x < mx + mw && y < my + mh
    };
    let monitor = at
        .and_then(|pt| monitors.iter().find(|m| contains(m, pt)))
        .or_else(|| monitors.iter().find(|m| m.is_primary().unwrap_or(false)))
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
    annotation_allowed: AtomicBool,
}

impl Watch {
    fn now_ms(&self) -> u64 {
        self.epoch.elapsed().as_millis() as u64
    }
}

/// On a Wayland desktop (Ubuntu's default) every capture goes through the system screenshot
/// tool: a flash, a sound and a saved file each time. So there ARS doesn't film the screen
/// once a second; it takes ONE picture when a question actually needs the screen.
fn on_demand_capture() -> bool {
    #[cfg(target_os = "linux")]
    {
        std::env::var_os("WAYLAND_DISPLAY").is_some()
            || std::env::var("XDG_SESSION_TYPE").is_ok_and(|v| v.eq_ignore_ascii_case("wayland"))
    }
    #[cfg(not(target_os = "linux"))]
    {
        false
    }
}

/// Start watching the primary display: one frame per second into a small in-memory buffer
/// (on Wayland: no loop, a single frame is taken when a question needs it, see ask_stream).
#[tauri::command]
fn start_watch(app: AppHandle, w: State<Watch>) -> Result<(), String> {
    if w.on.swap(true, Ordering::SeqCst) {
        return Ok(()); // already watching
    }
    w.ring.lock().map_err(|_| "watch buffer unavailable")?.clear();
    if on_demand_capture() {
        return Ok(());
    }
    let (on, ring, epoch) = (w.on.clone(), w.ring.clone(), w.epoch);
    std::thread::spawn(move || {
        let mut failures = 0;
        while on.load(Ordering::SeqCst) {
            let started = Instant::now();
            let overlay = app.get_webview_window("screen-overlay");
            if overlay.as_ref().is_some_and(|win| win.is_visible().unwrap_or(false)) {
                std::thread::sleep(FRAME_EVERY);
                continue;
            }
            match grab_jpeg(FRAME_EDGE, FRAME_QUALITY, &own_window_rects(&app), orb_center(&app)) {
                Ok(jpeg) => {
                    if overlay.as_ref().is_some_and(|win| win.is_visible().unwrap_or(false)) {
                        std::thread::sleep(FRAME_EVERY);
                        continue;
                    }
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
fn stop_watch(app: AppHandle, w: State<Watch>) {
    w.annotation_allowed.store(false, Ordering::SeqCst);
    clear_overlay(&app);
    w.on.store(false, Ordering::SeqCst);
    if let Ok(mut r) = w.ring.lock() {
        r.clear();
    }
}

// --- API key ------------------------------------------------------------------

/// Is a key saved for this provider? The key itself is never returned to the webview.
#[tauri::command]
fn has_api_key(keys: State<Keys>, provider: String) -> Result<bool, String> {
    Ok(keys.get(provider_arg(&provider)?).get()?.is_some())
}

#[tauri::command]
fn set_api_key(keys: State<Keys>, provider: String, key: String) -> Result<(), String> {
    let p = provider_arg(&provider)?;
    let key = secret::validate_key(p.id(), &key)?;
    keys.get(p).set(&key)
}

#[tauri::command]
fn clear_api_key(keys: State<Keys>, provider: String) -> Result<(), String> {
    keys.get(provider_arg(&provider)?).delete()
}

// --- shared folders (read-only) and web pages ----------------------------------

/// The folders shared with ARS, kept in Credential Manager (not in web storage).
struct Folders(Store);
impl Folders {
    fn roots(&self) -> Result<Vec<std::path::PathBuf>, String> {
        Ok(folders::parse_roots(self.0.get()?))
    }
}

#[tauri::command]
fn folders_list(f: State<Folders>) -> Result<Vec<String>, String> {
    Ok(f.roots()?.iter().map(|p| folders::pretty(p)).collect())
}

/// Opens the Windows folder picker. Only a folder the person clicks gets shared.
#[tauri::command]
async fn folder_add(f: State<'_, Folders>) -> Result<Vec<String>, String> {
    let picked = pick_folder().await?;
    if let Some(dir) = picked {
        let mut roots = f.roots()?;
        if folders::add_root(&mut roots, &dir)? {
            f.0.set(&folders::roots_json(&roots))?;
        }
    }
    folders_list(f)
}

#[cfg(windows)]
async fn pick_folder() -> Result<Option<std::path::PathBuf>, String> {
    tauri::async_runtime::spawn_blocking(|| rfd::FileDialog::new().set_title("Share a folder with ARS (read-only)").pick_folder())
        .await
        .map_err(|_| "The folder picker closed unexpectedly.".to_string())
}
/// Linux: the desktop's own folder picker, through the XDG portal.
#[cfg(target_os = "linux")]
async fn pick_folder() -> Result<Option<std::path::PathBuf>, String> {
    Ok(rfd::AsyncFileDialog::new()
        .set_title("Share a folder with ARS (read-only)")
        .pick_folder()
        .await
        .map(|h| h.path().to_path_buf()))
}
#[cfg(not(any(windows, target_os = "linux")))]
async fn pick_folder() -> Result<Option<std::path::PathBuf>, String> {
    Err("Sharing folders isn't supported on this system.".into())
}

#[tauri::command]
fn folder_remove(f: State<Folders>, path: String) -> Result<Vec<String>, String> {
    let roots: Vec<_> = f.roots()?.into_iter().filter(|p| folders::pretty(p) != path).collect();
    f.0.set(&folders::roots_json(&roots))?;
    folders_list(f)
}

#[tauri::command]
fn folder_list(f: State<Folders>, path: String) -> Result<String, String> {
    folders::list(&f.roots()?, &path)
}

#[tauri::command]
fn folder_read(f: State<Folders>, path: String) -> Result<String, String> {
    folders::read(&f.roots()?, &path)
}

// --- computer freedom (off unless Tommy switches it on in Settings) ---------------

struct Freedom(AtomicBool);

#[tauri::command]
fn set_computer_freedom(fr: State<Freedom>, on: bool) {
    fr.0.store(on, Ordering::SeqCst);
}

fn freedom_roots(fr: &State<Freedom>, f: &State<Folders>) -> Result<Vec<std::path::PathBuf>, String> {
    if !fr.0.load(Ordering::SeqCst) {
        return Err("Computer freedom is off (Settings).".into());
    }
    f.roots()
}

#[tauri::command]
fn computer_list(fr: State<Freedom>, f: State<Folders>, path: String) -> Result<String, String> {
    let shared = freedom_roots(&fr, &f)?;
    folders::list_path(&computer::readable(&shared, &path)?)
}

#[tauri::command]
fn computer_read(fr: State<Freedom>, f: State<Folders>, path: String) -> Result<String, String> {
    let shared = freedom_roots(&fr, &f)?;
    folders::read_path(&computer::readable(&shared, &path)?)
}

#[tauri::command]
fn computer_create(fr: State<Freedom>, f: State<Folders>, path: String, text: String) -> Result<String, String> {
    computer::create(&freedom_roots(&fr, &f)?, &path, &text)
}

#[tauri::command]
fn computer_mkdir(fr: State<Freedom>, f: State<Folders>, path: String) -> Result<String, String> {
    computer::mkdir(&freedom_roots(&fr, &f)?, &path)
}

/// Only called after Tommy clicked Allow in the orb's bubble.
#[tauri::command]
fn computer_change(fr: State<Freedom>, f: State<Folders>, path: String, text: String, append: bool) -> Result<String, String> {
    computer::change(&freedom_roots(&fr, &f)?, &path, &text, append)
}

/// Only called after Tommy clicked Allow. Goes to the Trash / Recycle Bin.
#[tauri::command]
fn computer_delete(fr: State<Freedom>, f: State<Folders>, path: String) -> Result<String, String> {
    computer::delete(&freedom_roots(&fr, &f)?, &path)
}

#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    browser::open(&url)
}

// --- test logs (testlog.rs) ------------------------------------------------------------------

/// Start this run's log folder; returns its path (shown in Settings).
#[tauri::command]
fn log_start(name: String, tz_min: i64) -> Result<String, String> {
    let dir = testlog::start(&name, tz_min)?;
    testlog::note(
        "start",
        &format!(
            "ARS {} on {} · GDK_BACKEND={:?} XDG_SESSION_TYPE={:?} WAYLAND_DISPLAY set: {} · WEBKIT_DISABLE_DMABUF_RENDERER={:?} JSC_useOMGJIT={:?}",
            env!("CARGO_PKG_VERSION"),
            std::env::consts::OS,
            std::env::var("GDK_BACKEND").ok(),
            std::env::var("XDG_SESSION_TYPE").ok(),
            std::env::var_os("WAYLAND_DISPLAY").is_some(),
            std::env::var("WEBKIT_DISABLE_DMABUF_RENDERER").ok(),
            std::env::var("JSC_useOMGJIT").ok(),
        ),
    );
    // Crash reports from the last runs (the system writes them after ARS is gone).
    std::thread::spawn(|| { testlog::collect_crashes(3 * 86_400); });
    Ok(dir)
}

#[tauri::command]
fn log_write(text: String) {
    testlog::write(&text);
}

/// The orb window is alive (sent every few seconds; the watchdog logs when it stops).
#[tauri::command]
fn log_heartbeat() {
    testlog::heartbeat();
}

/// A picture of a window, as a PNG in base64. Returns the file name inside the run's folder.
#[tauri::command]
fn log_image(label: String, png: String) -> Result<String, String> {
    testlog::image(&label, &png)
}

#[tauri::command]
fn open_logs() -> Result<(), String> {
    let dir = testlog::current_dir().or_else(testlog::root).ok_or("no logs folder")?;
    browser::open_logs_folder(&dir)
}

/// Linux: the orb window draws without the graphics card. Its web process grew by ~250 MB a second
/// on Tommy's NVIDIA laptop (7.5 GB after 30 s, then WebKit killed it: ExceededMemoryLimit, every
/// 2-3 minutes), most likely a per-frame buffer leak in WebKitGTK's GPU path while the orb
/// animates. The orb and the screen overlay don't need the GPU; the boards keep it for 3D.
/// ARS_ORB_GPU=1 turns this off.
#[cfg(target_os = "linux")]
fn without_gpu(win: &tauri::WebviewWindow) {
    if std::env::var_os("ARS_ORB_GPU").is_some() { return; }
    use webkit2gtk::{SettingsExt, WebViewExt};
    let label = win.label().to_string();
    let _ = win.with_webview(move |wv| {
        if let Some(settings) = WebViewExt::settings(&wv.inner()) {
            settings.set_hardware_acceleration_policy(webkit2gtk::HardwareAccelerationPolicy::Never);
            testlog::note("start", &format!("window \"{label}\" draws without the graphics card (memory leak guard)"));
        }
    });
}
#[cfg(not(target_os = "linux"))]
fn without_gpu(_win: &tauri::WebviewWindow) {}

/// When a window's web content crashes (Linux: WebKitWebProcess, e.g. in the graphics driver),
/// write it to the log, tell the orb, and reload the window so ARS keeps working.
#[cfg(target_os = "linux")]
fn watch_crashes(win: &tauri::WebviewWindow) {
    use webkit2gtk::WebViewExt;
    let label = win.label().to_string();
    let app = win.app_handle().clone();
    let _ = win.with_webview(move |wv| {
        let view = wv.inner();
        view.connect_web_process_terminated(move |view, reason| {
            testlog::note("crash", &format!("window \"{label}\": its web content process ended ({reason:?}); reloading the window · {}", testlog::memory_line()));
            let _ = app.emit("ars:window-crashed", label.clone());
            view.reload();
            // The system's crash report appears a little later.
            std::thread::spawn(|| {
                for wait in [20u64, 60] {
                    std::thread::sleep(Duration::from_secs(wait));
                    if testlog::collect_crashes(900) > 0 { break; }
                }
            });
        });
    });
}
#[cfg(not(target_os = "linux"))]
fn watch_crashes(_win: &tauri::WebviewWindow) {}

// --- asking -------------------------------------------------------------------

/// Bumped by every new question and by cancel: a stream stops once it isn't the latest.
struct AskGen(Arc<AtomicU64>);

#[derive(Clone, Serialize)]
#[serde(tag = "t", rename_all = "lowercase")]
enum AskEvent {
    Text { s: String },
    Thinking,
    Usage { u: sse::Usage },
    Done,
}

/// Stream an answer using the stored key of the model's provider. With `frames`, the
/// recent screen frames are attached to the question here in Rust; they never pass
/// through the webview.
#[tauri::command]
async fn ask_stream(
    app: AppHandle,
    keys: State<'_, Keys>,
    w: State<'_, Watch>,
    gen: State<'_, AskGen>,
    body: serde_json::Value,
    frames: bool,
    on_event: Channel<AskEvent>,
) -> Result<(), String> {
    let counter = gen.0.clone();
    let mine = counter.fetch_add(1, Ordering::SeqCst) + 1;
    let req = ask::parse_request(&body)?;
    let key = keys
        .get(req.provider)
        .get()?
        .ok_or_else(|| format!("Add your {} API key in Settings first.", req.provider.name()))?;
    w.annotation_allowed.store(false, Ordering::SeqCst);
    let mut picked = Vec::new();
    if frames && w.on.load(Ordering::SeqCst) {
        if on_demand_capture() {
            // One picture, now, for this question only.
            let hide = own_window_rects(&app);
            let at = orb_center(&app);
            if let Ok(Ok(jpeg)) = tauri::async_runtime::spawn_blocking(move || grab_jpeg(FRAME_EDGE, FRAME_QUALITY, &hide, at)).await {
                let frame = watch::Frame {
                    at_ms: w.now_ms(),
                    jpeg_b64: base64::engine::general_purpose::STANDARD.encode(jpeg),
                };
                if let Ok(mut r) = w.ring.lock() {
                    r.clear();
                    r.push(frame);
                }
            }
        }
        picked = w.ring.lock().map_err(|_| "watch buffer unavailable")?.select(w.now_ms());
        w.annotation_allowed.store(!picked.is_empty(), Ordering::SeqCst);
    }
    let mut thinking_sent = false;
    ask::stream(
        &key,
        &req,
        &picked,
        || counter.load(Ordering::SeqCst) != mine,
        |d| {
            let _ = match d {
                sse::Delta::Text(s) => on_event.send(AskEvent::Text { s }),
                sse::Delta::Thinking if !thinking_sent => {
                    thinking_sent = true;
                    on_event.send(AskEvent::Thinking)
                }
                sse::Delta::Usage(u) => on_event.send(AskEvent::Usage { u }),
                sse::Delta::Stop => on_event.send(AskEvent::Done),
                _ => Ok(()),
            };
        },
    )
    .await
}

#[tauri::command]
fn cancel_ask(app: AppHandle, gen: State<AskGen>, w: State<Watch>) {
    w.annotation_allowed.store(false, Ordering::SeqCst);
    clear_overlay(&app);
    gen.0.fetch_add(1, Ordering::SeqCst);
}

// --- temporary desktop annotations --------------------------------------------

struct OverlayGen(Arc<AtomicU64>);

#[derive(Clone, Deserialize, Serialize)]
struct ScreenMark {
    shape: String,
    p: [f64; 4],
    c: String,
}
impl ScreenMark {
    fn valid(&self) -> bool {
        let [x, y, a, b] = self.p;
        self.p.iter().all(|v| v.is_finite() && (0.0..=1000.0).contains(v))
            && matches!(self.c.as_str(), "orange" | "amber" | "red" | "blue" | "green" | "white" | "dim")
            && (self.shape == "arrow" || (self.shape == "circle" && a >= 5.0 && b >= 5.0 && x + a <= 1000.0 && y + b <= 1000.0))
    }
}

fn clear_overlay(app: &AppHandle) {
    app.state::<OverlayGen>().0.fetch_add(1, Ordering::SeqCst);
    if let Some(win) = app.get_webview_window("screen-overlay") {
        let _ = app.emit_to("screen-overlay", "screen:marks", Vec::<ScreenMark>::new());
        let _ = win.hide();
    }
}

#[tauri::command]
fn clear_screen_marks(app: AppHandle) { clear_overlay(&app); }

#[tauri::command]
fn show_screen_marks(app: AppHandle, w: State<Watch>, overlay_gen: State<OverlayGen>, marks: Vec<ScreenMark>) -> Result<(), String> {
    // The self-test draws one circle without watching the screen (it only checks the windows survive).
    if !selftest_mode() && (!w.on.load(Ordering::SeqCst) || !w.annotation_allowed.load(Ordering::SeqCst)) {
        return Err("No screen context for this question".into());
    }
    if marks.is_empty() || marks.len() > 6 || !marks.iter().all(ScreenMark::valid) {
        return Err("Invalid desktop annotations".into());
    }
    let win = app.get_webview_window("screen-overlay").ok_or("Screen overlay unavailable")?;
    let monitor = orb_monitor(&app).ok_or("No screen found")?;
    // Linux: a window that was never shown has no GDK window yet, and tao's "ignore clicks"
    // unwraps it: that panicked inside the event loop (Tommy's log, 2026-12-19 16:21) and from
    // then on no window could be shown or moved. Give it its GDK window first.
    #[cfg(target_os = "linux")]
    {
        use gtk::prelude::WidgetExt;
        let gw = win.gtk_window().map_err(|e| e.to_string())?;
        gw.realize();
        if gw.window().is_none() { return Err("Screen overlay not ready".into()); }
    }
    // Fail closed: never show a fullscreen window unless clicks pass through it.
    win.set_ignore_cursor_events(true).map_err(|e| e.to_string())?;
    win.set_focusable(false).map_err(|e| e.to_string())?;
    win.set_position(*monitor.position()).map_err(|e| e.to_string())?;
    win.set_size(*monitor.size()).map_err(|e| e.to_string())?;
    app.emit_to("screen-overlay", "screen:marks", marks).map_err(|e| e.to_string())?;
    win.show().map_err(|e| e.to_string())?;
    let generation = overlay_gen.0.clone();
    let mine = generation.fetch_add(1, Ordering::SeqCst) + 1;
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(12));
        let owner = app.clone();
        let _ = app.run_on_main_thread(move || {
            if generation.load(Ordering::SeqCst) == mine { clear_overlay(&owner); }
        });
    });
    Ok(())
}

// --- windows ------------------------------------------------------------------

// Windows pop out of the orb (start small at the orb, grow and slide into place) and shrink
// back into it when they're cleared. The orb itself stays put.
static ANIM: Mutex<Option<std::collections::HashMap<String, u64>>> = Mutex::new(None);
/// Start an animation for a window; any older one for the same window stops.
fn anim_start(label: &str) -> u64 {
    let mut g = ANIM.lock().unwrap_or_else(|e| e.into_inner());
    let n = g.get_or_insert_with(Default::default).entry(label.to_string()).or_insert(0);
    *n += 1;
    *n
}
fn anim_current(label: &str) -> u64 {
    let g = ANIM.lock().unwrap_or_else(|e| e.into_inner());
    g.as_ref().and_then(|m| m.get(label).copied()).unwrap_or(0)
}
const ANIM_STEPS: u32 = 14;
const ANIM_FRAME: Duration = Duration::from_millis(16);
fn min_size_of(_label: &str) -> LogicalSize<f64> {
    LogicalSize::new(340.0, 230.0)
}
/// A box's size on the orb's screen when the column holds `rows` boxes. They stack in one column on
/// the right side, window 1 at the top, 2 under it, 3 under 2 (Tommy's standard, 2026-12-19). With one
/// or two open they're big; when the third opens they all shrink so three fit (2026-12-23: too small on 4K).
/// Always computed, never read back: on Linux a window that hasn't been shown yet reports 0 x 0
/// (it only learns its size from the window manager once it's on screen).
fn full_size(app: &AppHandle, rows: u32) -> tauri::PhysicalSize<u32> {
    let (k, mw, mh) = orb_monitor(app)
        .map(|m| (m.scale_factor(), m.size().width as f64, m.size().height as f64))
        .unwrap_or((1.0, 1920.0, 1080.0));
    let (w, h) = box_size(mw / k, mh / k, rows);
    tauri::PhysicalSize::new((w * k) as u32, (h * k) as u32)
}
/// Box size in logical pixels for a screen of `sw` x `sh` logical pixels, with `rows` boxes in the column.
/// Everything is a share of the screen, so a 4K screen at 100% gets the same picture as one at 200%.
fn box_size(sw: f64, sh: f64, rows: u32) -> (f64, f64) {
    let rows = rows.clamp(2, 3) as f64;
    let room = (sh - BOX_TOP - BOX_BOTTOM - (rows - 1.0) * BOX_GAP) / rows;
    let w = (sw * 0.42).max(400.0);
    let h = (w * 0.61).min(room).max(230.0);
    (w.min(h * 1.78).max(400.0), h)
}
/// Window 1's distance from the top of the screen, the space kept free at the bottom, and the
/// gap between boxes (logical pixels).
const BOX_TOP: f64 = 40.0;
const BOX_BOTTOM: f64 = 50.0;
const BOX_GAP: f64 = 10.0;
#[cfg(test)]
mod box_tests {
    use super::*;
    #[test]
    fn boxes_fit_in_one_column_and_scale_with_the_screen() {
        for (sw, sh) in [(1920.0, 1080.0), (1920.0, 1200.0), (1366.0, 768.0), (2560.0, 1440.0), (3840.0, 2160.0)] {
            for rows in [2u32, 3] {
                let (w, h) = box_size(sw, sh, rows);
                let n = rows as f64;
                assert!(BOX_TOP + n * h + (n - 1.0) * BOX_GAP <= sh - BOX_BOTTOM + 0.5 || h == 230.0, "{sw}x{sh}/{rows}: {w}x{h}");
                assert!(w <= sw * 0.43, "{sw}x{sh}/{rows}: {w}x{h}");
            }
        }
        // Tommy's 4K laptop (1920x1080 at 200%): was 576x323 whatever was open.
        let (w, h) = box_size(1920.0, 1080.0, 2);
        assert!(w > 790.0 && h > 480.0, "{w}x{h}");
        let (w3, h3) = box_size(1920.0, 1080.0, 3);
        assert!(w3 > 565.0 && h3 > 320.0, "{w3}x{h3}");
        // 4K at 100%: twice as many pixels, not a capped little window.
        assert!(box_size(3840.0, 2160.0, 2).0 > 1.9 * w);
    }
}

fn lerp(a: i32, b: i32, t: f64) -> i32 {
    a + ((b - a) as f64 * t).round() as i32
}

/// Show `win` at `to` with `size`, growing out of the orb.
fn pop_from_orb(app: &AppHandle, win: &tauri::WebviewWindow, to: PhysicalPosition<i32>, size: tauri::PhysicalSize<u32>) -> Result<(), String> {
    let Some((ox, oy)) = orb_center(app) else {
        testlog::note("window", &format!("{} shown without the pop-out (couldn't find the orb)", win.label()));
        let _ = win.set_size(size);
        let _ = win.set_position(to);
        return show_pinned(win);
    };
    let label = win.label().to_string();
    let g = anim_start(&label);
    set_shrinking(&label, false);
    let small = tauri::PhysicalSize::new((size.width / 8).max(60), (size.height / 8).max(40));
    let start = PhysicalPosition::new(ox - small.width as i32 / 2, oy - small.height as i32 / 2);
    let _ = win.set_min_size(None::<tauri::Size>);
    let _ = win.set_size(small);
    let _ = win.set_position(start);
    show_pinned(win)?;
    glide(win, g, start, small, to, size, "popped out of the orb");
    Ok(())
}

/// Move and resize `win` smoothly from one place to another (animation number `g`).
fn glide(win: &tauri::WebviewWindow, g: u64, start: PhysicalPosition<i32>, small: tauri::PhysicalSize<u32>, to: PhysicalPosition<i32>, size: tauri::PhysicalSize<u32>, what: &'static str) {
    let label = win.label().to_string();
    if let Ok(mut m) = ANIM_TARGET.lock() {
        m.get_or_insert_with(Default::default).insert(label.clone(), (to.x, to.y));
    }
    let w = win.clone();
    std::thread::spawn(move || {
        for i in 1..=ANIM_STEPS {
            std::thread::sleep(ANIM_FRAME);
            if anim_current(&label) != g { break; }
            let t = i as f64 / ANIM_STEPS as f64;
            let e = 1.0 - (1.0 - t).powi(3); // ease out
            let _ = w.set_size(tauri::PhysicalSize::new(lerp(small.width as i32, size.width as i32, e) as u32, lerp(small.height as i32, size.height as i32, e) as u32));
            let _ = w.set_position(PhysicalPosition::new(lerp(start.x, to.x, e), lerp(start.y, to.y, e)));
        }
        if anim_current(&label) == g {
            let _ = w.set_size(size);
            let _ = w.set_position(to);
            if let Ok(mut m) = ANIM_TARGET.lock() {
                if let Some(m) = m.as_mut() { m.remove(&label); }
            }
            // For the test log: did the window manager put it where ARS asked?
            std::thread::sleep(Duration::from_millis(250));
            let at = w.outer_position().map(|p| format!("{},{}", p.x, p.y)).unwrap_or_else(|_| "?".into());
            let got = w.outer_size().map(|s| format!("{}x{}", s.width, s.height)).unwrap_or_else(|_| "?".into());
            testlog::note("window", &format!("{label} {what} (from {},{}): asked for {},{} {}x{}, it is at {at} {got}", start.x, start.y, to.x, to.y, size.width, size.height));
        }
        let _ = w.set_min_size(Some(min_size_of(&label)));
    });
}

/// Where box `n` stands in a column of `rows`.
fn slot(app: &AppHandle, n: i32, rows: u32) -> Option<PhysicalPosition<i32>> {
    let m = orb_monitor(app)?;
    let k = m.scale_factor();
    let s = full_size(app, rows);
    let x = m.position().x + m.size().width as i32 - s.width as i32 - (24.0 * k) as i32;
    let y = m.position().y + (BOX_TOP * k) as i32 + (s.height as i32 + (BOX_GAP * k) as i32) * (n - 1);
    Some(PhysicalPosition::new(x, y))
}

/// Which column layout (2 or 3 rows) this box is standing in, or None if Tommy moved or resized it.
fn standing_in(app: &AppHandle, win: &tauri::WebviewWindow, n: i32) -> Option<u32> {
    // Still gliding there: its target counts, not where it is right now.
    let heading = ANIM_TARGET.lock().ok().and_then(|m| m.as_ref().and_then(|m| m.get(win.label()).copied()));
    let near = |a: i32, b: i32| (a - b).abs() <= 24;
    for rows in [2u32, 3] {
        let (Some(p), s) = (slot(app, n, rows), full_size(app, rows)) else { continue };
        if let Some((x, y)) = heading {
            if near(x, p.x) && near(y, p.y) { return Some(rows); }
        } else if let (Ok(at), Ok(size)) = (win.outer_position(), win.outer_size()) {
            if near(at.x, p.x) && near(at.y, p.y) && near(size.width as i32, s.width as i32) && near(size.height as i32, s.height as i32) {
                return Some(rows);
            }
        }
    }
    None
}

/// Make the boxes already on screen fit a column of `rows`. One that Tommy moved or resized stays as he left it.
fn relayout(app: &AppHandle, rows: u32) {
    for (n, label) in [(1, "board"), (2, "board-2")] {
        let Some(win) = app.get_webview_window(label) else { continue };
        if !showing(&win) || standing_in(app, &win, n).map_or(true, |r| r == rows) { continue; }
        let (Some(to), Ok(from), Ok(size)) = (slot(app, n, rows), win.outer_position(), win.outer_size()) else { continue };
        let g = anim_start(label);
        let _ = win.set_min_size(None::<tauri::Size>);
        glide(&win, g, from, size, to, full_size(app, rows), "made room in the column");
    }
}

/// Rows the column needs: three only while (or when) window 3 is open.
fn rows_for(app: &AppHandle, opening: u8) -> u32 {
    if opening >= 3 || app.get_webview_window("board-3").is_some_and(|w| showing(&w)) { 3 } else { 2 }
}

/// Shrink `win` back into the orb, then hide it (its size and place are kept for next time).
fn shrink_into_orb(app: &AppHandle, win: &tauri::WebviewWindow) {
    let (Some((ox, oy)), Ok(size), Ok(pos)) = (orb_center(app), win.outer_size(), win.outer_position()) else {
        let _ = win.hide();
        return;
    };
    let label = win.label().to_string();
    let g = anim_start(&label);
    set_shrinking(&label, true);
    let small = tauri::PhysicalSize::new((size.width / 8).max(60), (size.height / 8).max(40));
    let end = PhysicalPosition::new(ox - small.width as i32 / 2, oy - small.height as i32 / 2);
    let _ = win.set_min_size(None::<tauri::Size>);
    let w = win.clone();
    std::thread::spawn(move || {
        for i in 1..=ANIM_STEPS {
            std::thread::sleep(ANIM_FRAME);
            if anim_current(&label) != g { break; }
            let t = i as f64 / ANIM_STEPS as f64;
            let e = t * t; // ease in
            let _ = w.set_size(tauri::PhysicalSize::new(lerp(size.width as i32, small.width as i32, e) as u32, lerp(size.height as i32, small.height as i32, e) as u32));
            let _ = w.set_position(PhysicalPosition::new(lerp(pos.x, end.x, e), lerp(pos.y, end.y, e)));
        }
        // Interrupted by a new pop-out: that animation owns the window now.
        if anim_current(&label) == g {
            let _ = w.hide();
            let _ = w.set_size(size);
            let _ = w.set_position(pos);
            set_shrinking(&label, false);
        }
        let _ = w.set_min_size(Some(min_size_of(&label)));
    });
}

/// Show the drawing board (top right of the screen the orb is on) without stealing focus.
#[tauri::command]
fn show_board(app: AppHandle) -> Result<(), String> {
    let board = app.get_webview_window("board").ok_or("board window missing")?;
    if !showing(&board) {
        let rows = rows_for(&app, 1);
        let size = full_size(&app, rows);
        let to = slot(&app, 1, rows).unwrap_or_else(|| board.outer_position().unwrap_or(PhysicalPosition::new(0, 0)));
        pop_from_orb(&app, &board, to, size)?;
    } else {
        relayout(&app, rows_for(&app, 1));
    }
    Ok(())
}

/// Hide every explanation box: they shrink back into the orb.
#[tauri::command]
fn hide_board(app: AppHandle) -> Result<(), String> {
    for label in ["board", "board-2", "board-3"] {
        if let Some(b) = app.get_webview_window(label) {
            if b.is_visible().unwrap_or(false) {
                shrink_into_orb(&app, &b);
            }
        }
    }
    Ok(())
}

/// The orb window is exactly as big as what it shows (orb, bubble, settings), so it
/// never blocks clicks on the apps behind it.
#[tauri::command]
fn set_bar_size(app: AppHandle, width: f64, height: f64) -> Result<(), String> {
    let bar = app.get_webview_window("main").ok_or("main window missing")?;
    bar.set_size(LogicalSize::new(width.clamp(80.0, 2000.0), height.clamp(80.0, 1900.0)))
        .map_err(|e| e.to_string())
}

/// Show explanation box `n`. Box 1 is the quick explanation (top right). Box 2 holds the
/// detailed 3D model, box 3 a close-up: created on first use, to the left of box 1.
/// Async on purpose: it can create a window, and creating a window inside a synchronous
/// command deadlocks on Windows (the command holds the main thread that WebView2 needs).
/// That froze ARS the first time window 2 or 3 opened.
#[tauri::command]
async fn open_board(app: AppHandle, n: u8) -> Result<String, String> {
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
            .inner_size(BOX_START_W, BOX_START_H)
            .min_inner_size(340.0, 230.0)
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
            .map(|w| { watch_crashes(&w); w })
            .map_err(|e| e.to_string())?,
    };
    if !showing(&win) {
        if !showing(&first) {
            show_board(app.clone())?;
        }
        // Window 1 may still be growing out of the orb: place this one from where it's going, not
        // where it is right now. If Tommy dragged window 1 away, this one follows it.
        let rows = rows_for(&app, n);
        let home = standing_in(&app, &first, 1).is_some();
        relayout(&app, rows);
        let first_to = if home { slot(&app, 1, rows) } else { first_target(&app, &first) };
        let s = full_size(&app, rows);
        if let Some(p) = first_to {
            let k = first.scale_factor().unwrap_or(1.0);
            // One column on the right: window 2 under window 1, window 3 under window 2.
            let step = s.height as i32 + (BOX_GAP * k) as i32;
            let to = PhysicalPosition::new(p.x, p.y + step * (n as i32 - 1));
            pop_from_orb(&app, &win, to, s)?;
        } else {
            let _ = win.set_size(s);
            show_pinned(&win)?;
        }
    }
    Ok(label)
}

/// Where window 1 sits (or is heading, while it pops out of the orb).
fn first_target(_app: &AppHandle, first: &tauri::WebviewWindow) -> Option<PhysicalPosition<i32>> {
    let heading = ANIM_TARGET.lock().ok().and_then(|m| m.as_ref().and_then(|m| m.get(first.label()).copied()));
    heading.map(|(x, y)| PhysicalPosition::new(x, y)).or_else(|| first.outer_position().ok())
}
/// Windows currently shrinking into the orb: they count as closed (a new answer pops them out again).
static SHRINKING: Mutex<Vec<String>> = Mutex::new(Vec::new());
fn shrinking(label: &str) -> bool {
    SHRINKING.lock().map(|v| v.iter().any(|l| l == label)).unwrap_or(false)
}
fn set_shrinking(label: &str, on: bool) {
    if let Ok(mut v) = SHRINKING.lock() {
        v.retain(|l| l != label);
        if on { v.push(label.to_string()); }
    }
}
/// Shown and staying shown (not on its way into the orb).
fn showing(win: &tauri::WebviewWindow) -> bool {
    win.is_visible().unwrap_or(false) && !shrinking(win.label())
}

/// Where each window is heading while it grows out of the orb.
static ANIM_TARGET: Mutex<Option<std::collections::HashMap<String, (i32, i32)>>> = Mutex::new(None);

/// Quit for sure: ask Tauri to exit cleanly, and if anything
/// (a model thread, a stuck window) holds the process up, end it after 1.5 s anyway.
fn quit(app: &AppHandle) {
    testlog::quitting("ARS quit normally");
    // Schedule the emergency exit BEFORE any call that might wait on a stuck window.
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

/// Memory of the biggest webview process (MB), for the leak probe in the log.
#[tauri::command]
fn webview_memory_mb() -> u64 {
    testlog::biggest_webview_mb()
}

/// Start the orb window's web process afresh (it reloads, and the orb brings its topic back).
/// The memory guard uses it while ARS is idle: on Tommy's laptop that process grows until the
/// system kills it, and a fresh one starts small.
#[tauri::command]
fn restart_orb_process(app: AppHandle) -> Result<(), String> {
    let win = app.get_webview_window("main").ok_or("orb window missing")?;
    testlog::note("memory", &format!("restarting the orb window's process to free memory · {}", testlog::memory_line()));
    #[cfg(target_os = "linux")]
    {
        use webkit2gtk::WebViewExt;
        win.with_webview(|wv| wv.inner().terminate_web_process()).map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = win;
    }
    Ok(())
}

/// How many times the orb window has started in this run (1 = normal; more = it crashed and reloaded).
#[tauri::command]
fn orb_starts() -> u32 {
    static STARTS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    STARTS.fetch_add(1, Ordering::SeqCst) + 1
}

// --- Pocket TTS: the default voice (native, streamed) ------------------------------------------

#[tauri::command]
fn pocket_available() -> bool {
    pocket::Pocket::available()
}

/// Load the Pocket voice and prepare one of its voices. Returns how long that took (ms).
#[tauri::command]
async fn pocket_warm(p: State<'_, Arc<pocket::Pocket>>, voice: String) -> Result<u64, String> {
    let p = p.inner().clone();
    tauri::async_runtime::spawn_blocking(move || p.warm(&voice)).await.map_err(|e| e.to_string())?
}

/// Speak a sentence: raw little-endian f32 samples (24 kHz) arrive on `on_audio` piece by piece
/// as they're made; the answer says how long it took.
#[tauri::command]
async fn pocket_say(
    p: State<'_, Arc<pocket::Pocket>>,
    text: String,
    voice: String,
    on_audio: tauri::ipc::Channel<tauri::ipc::InvokeResponseBody>,
) -> Result<serde_json::Value, String> {
    if text.len() > 2000 {
        return Err("sentence too long".into());
    }
    let p = p.inner().clone();
    let s = tauri::async_runtime::spawn_blocking(move || {
        let r = p.speak(&text, &voice, |pcm| on_audio.send(tauri::ipc::InvokeResponseBody::Raw(tts::to_bytes(pcm))).is_ok());
        // An empty piece marks the end (channel pieces can arrive after the answer).
        let _ = on_audio.send(tauri::ipc::InvokeResponseBody::Raw(Vec::new()));
        r
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(serde_json::json!({ "frames": s.frames, "samples": s.samples, "firstAudioMs": s.first_audio_ms, "totalMs": s.total_ms }))
}

/// Stop the sentence being made (the user interrupted).
#[tauri::command]
fn pocket_cancel(p: State<'_, Arc<pocket::Pocket>>) {
    p.cancel();
}

/// CI starts the app with ARS_SELFTEST=1 to measure model loading inside the real window.
#[tauri::command]
fn selftest_mode() -> bool {
    std::env::var("ARS_SELFTEST").is_ok_and(|v| v == "1")
}

/// Self-test only: print a progress line right away (so a CI timeout shows where it stopped).
#[tauri::command]
fn selftest_note(line: String) {
    if selftest_mode() {
        use std::io::Write;
        println!("[selftest] {line}");
        let _ = std::io::stdout().flush();
    }
}

/// Self-test only: seconds to keep the windows up before quitting (ARS_SELFTEST_HOLD).
#[tauri::command]
fn selftest_hold() -> String {
    if selftest_mode() { std::env::var("ARS_SELFTEST_HOLD").unwrap_or_default() } else { String::new() }
}

/// Self-test only: where each ARS window is, how big, and whether it's pinned on top.
#[tauri::command]
fn selftest_windows(app: AppHandle) -> String {
    if !selftest_mode() {
        return String::new();
    }
    let mut out = Vec::new();
    for label in ["main", "board", "board-2", "board-3"] {
        let Some(w) = app.get_webview_window(label) else { out.push(format!("{label}: not created")); continue };
        let p = w.outer_position().map(|p| format!("{},{}", p.x, p.y)).unwrap_or_else(|_| "?".into());
        let s = w.outer_size().map(|s| format!("{}x{}", s.width, s.height)).unwrap_or_else(|_| "?".into());
        out.push(format!(
            "{label}: visible {} at {p} size {s} on-top {}",
            w.is_visible().unwrap_or(false),
            w.is_always_on_top().map(|b| b.to_string()).unwrap_or_else(|_| "?".into())
        ));
    }
    if let Some(m) = orb_monitor(&app) {
        out.push(format!("orb monitor: at {},{} size {}x{} scale {}", m.position().x, m.position().y, m.size().width, m.size().height, m.scale_factor()));
    }
    #[cfg(target_os = "linux")]
    out.push(format!("GDK_BACKEND={:?} WEBKIT_DISABLE_DMABUF_RENDERER={:?}", std::env::var("GDK_BACKEND").ok(), std::env::var("WEBKIT_DISABLE_DMABUF_RENDERER").ok()));
    out.join("\n")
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

/// WebKitGTK (the Linux webview) refuses the microphone unless the app allows it. Allow
/// the microphone only (never the camera or screen), and only for ARS's own orb window.
#[cfg(target_os = "linux")]
fn allow_microphone(app: &AppHandle) {
    use webkit2gtk::glib::prelude::Cast;
    use webkit2gtk::{PermissionRequestExt, SettingsExt, UserMediaPermissionRequest, UserMediaPermissionRequestExt, WebViewExt};
    let Some(win) = app.get_webview_window("main") else { return };
    let _ = win.with_webview(|wv| {
        let view = wv.inner();
        if let Some(settings) = WebViewExt::settings(&view) {
            settings.set_enable_media_stream(true);
        }
        view.connect_permission_request(|_, req| {
            match req.downcast_ref::<UserMediaPermissionRequest>() {
                Some(m) if m.is_for_audio_device() && !m.is_for_video_device() => req.allow(),
                _ => req.deny(),
            }
            true
        });
    });
}

/// On a Wayland desktop (Ubuntu's default) apps may not place their own windows or keep
/// themselves above others: GNOME ignores both, so the orb wasn't pinned and every box
/// opened dead centre, on top of each other. Running through XWayland (GDK's X11 backend)
/// gives ARS back always-on-top and its window positions. Set `ARS_NATIVE_WAYLAND=1` to opt out.
/// Must run before GTK starts. Screen capture still detects Wayland (WAYLAND_DISPLAY stays set).
#[cfg(target_os = "linux")]
fn prefer_x11_on_wayland() {
    let wayland = std::env::var_os("WAYLAND_DISPLAY").is_some()
        || std::env::var("XDG_SESSION_TYPE").is_ok_and(|v| v.eq_ignore_ascii_case("wayland"));
    let opted_out = std::env::var("ARS_NATIVE_WAYLAND").is_ok_and(|v| v == "1");
    if wayland && !opted_out && std::env::var_os("GDK_BACKEND").is_none() && std::env::var_os("DISPLAY").is_some() {
        std::env::set_var("GDK_BACKEND", "x11");
    }
    // WebKitGTK's DMA-BUF renderer shows blank (or crashing) windows on many NVIDIA setups,
    // especially through XWayland. The shared-memory path works everywhere; WebGL still uses the GPU.
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
    // WebKit's top-level WebAssembly optimizer (OMG) leaks gigabytes while the speech recognizer runs
    // in the orb window. Without it the orb stays under ~720 MB and transcribes about as fast (Tommy's
    // laptop, 2026-12-23). WebKit's web processes inherit this; start ARS with JSC_useOMGJIT=1 to compare.
    if std::env::var_os("JSC_useOMGJIT").is_none() {
        std::env::set_var("JSC_useOMGJIT", "0");
    }
}

/// Show a window and make sure it is (still) pinned above other apps.
fn show_pinned(win: &tauri::WebviewWindow) -> Result<(), String> {
    win.show().map_err(|e| e.to_string())?;
    let _ = win.set_always_on_top(true);
    Ok(())
}

pub fn run() {
    // A Rust panic goes to the test log too (with where it happened).
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        testlog::note("PANIC", &format!("{info}"));
        default_hook(info);
    }));
    #[cfg(target_os = "linux")]
    prefer_x11_on_wayland();
    tauri::Builder::default()
        .manage(Folders(secret::default_store("allowed-folders")))
        .manage(Keys {
            anthropic: secret::default_store("anthropic-api-key"),
            openai: secret::default_store("openai-api-key"),
        })
        .manage(Watch {
            on: Arc::new(AtomicBool::new(false)),
            ring: Arc::new(Mutex::new(watch::FrameRing::new(watch::RING_CAP))),
            epoch: Instant::now(),
            annotation_allowed: AtomicBool::new(false),
        })
        .manage(OverlayGen(Arc::new(AtomicU64::new(0))))
        .manage(Freedom(AtomicBool::new(false)))
        .manage(AskGen(Arc::new(AtomicU64::new(0))))
        .manage(Arc::new(tts::Tts::default()))
        .manage(Arc::new(pocket::Pocket::default()))
        .plugin(
            tauri::plugin::Builder::<tauri::Wry, ()>::new("nav-lock")
                .on_navigation(|_webview, url| navigation_allowed(url))
                .build(),
        )
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        if shortcut.matches(Modifiers::CONTROL | Modifiers::ALT, Code::KeyQ) { quit(app); }
                        else { let _ = app.emit("ars-hotkey", ()); }
                    }
                })
                .build(),
        )
        .setup(|app| {
            place_bar(app.handle());
            if let Some(bar) = app.get_webview_window("main") {
                let _ = bar.set_always_on_top(true);
            }
            #[cfg(target_os = "linux")]
            allow_microphone(app.handle());
            for label in ["main", "board", "screen-overlay"] {
                if let Some(w) = app.get_webview_window(label) { watch_crashes(&w); }
            }
            for label in ["main", "screen-overlay"] {
                if let Some(w) = app.get_webview_window(label) { without_gpu(&w); }
            }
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
            if let Err(e) = app.global_shortcut().register(Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyQ)) {
                eprintln!("ARS: couldn't register emergency exit Ctrl+Alt+Q ({e})");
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
            show_screen_marks,
            folders_list,
            folder_add,
            folder_remove,
            folder_list,
            folder_read,
            open_url,
            set_computer_freedom,
            computer_list,
            computer_read,
            computer_create,
            computer_mkdir,
            computer_change,
            computer_delete,
            clear_screen_marks,
            show_board,
            open_board,
            hide_board,
            set_bar_size,
            quit_app,
            hide_extra_boards,
            selftest_mode,
            selftest_report,
            selftest_windows,
            selftest_hold,
            selftest_note,
            tts_available,
            tts_warm,
            tts_run,
            pocket_available,
            webview_memory_mb,
            restart_orb_process,
            orb_starts,
            pocket_warm,
            pocket_say,
            pocket_cancel,
            log_start,
            log_write,
            log_heartbeat,
            log_image,
            open_logs
        ])
        .run(tauri::generate_context!())
        .expect("error while running ARS");
}

#[cfg(test)]
mod tests {
    use super::{navigation_allowed, ScreenMark};

    #[test]
    fn annotation_bounds_and_shapes() {
        let mut mark = ScreenMark { shape: "circle".into(), p: [10.,10.,20.,20.], c:"orange".into() };
        assert!(mark.valid());
        mark.p = [990.,10.,20.,20.];
        assert!(!mark.valid());
        mark.shape = "click".into();
        assert!(!mark.valid());
    }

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
