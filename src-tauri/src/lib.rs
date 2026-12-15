use base64::Engine;
use image::{imageops::FilterType, DynamicImage, ImageEncoder};
use tauri::Emitter;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

const MAX_EDGE: u32 = 1568;

/// Capture the primary monitor, downscale to what the model can use, return base64 JPEG.
#[tauri::command]
fn capture_screen() -> Result<String, String> {
    let monitors = xcap::Monitor::all().map_err(|e| e.to_string())?;
    let monitor = monitors.first().ok_or("no monitor found")?;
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

pub fn run() {
    tauri::Builder::default()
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
            app.global_shortcut().register(Shortcut::new(
                Some(Modifiers::CONTROL | Modifiers::ALT),
                Code::Space,
            ))?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![capture_screen])
        .run(tauri::generate_context!())
        .expect("error while running ARS");
}
