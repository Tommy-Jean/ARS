fn main() {
    // The natural voice model is compiled into the app when present (`npm run models` puts it
    // there). Without it the app still builds, and falls back to Windows voices.
    println!("cargo::rustc-check-cfg=cfg(has_kokoro)");
    println!("cargo:rerun-if-changed=models/kokoro-q8.onnx");
    if std::path::Path::new("models/kokoro-q8.onnx").exists() {
        println!("cargo:rustc-cfg=has_kokoro");
    }
    tauri_build::build()
}
