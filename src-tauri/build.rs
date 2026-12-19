fn main() {
    // The natural voice model is compiled into the app when present (`npm run models` puts it
    // there). Without it the app still builds, and falls back to Windows voices.
    println!("cargo::rustc-check-cfg=cfg(has_kokoro)");
    println!("cargo:rerun-if-changed=models/kokoro-q8.onnx");
    if std::path::Path::new("models/kokoro-q8.onnx").exists() {
        println!("cargo:rustc-cfg=has_kokoro");
    }
    // Pocket TTS (the default voice): all six files, or none.
    println!("cargo::rustc-check-cfg=cfg(has_pocket)");
    let pocket = ["flow_lm_main_int8.onnx", "flow_lm_flow_int8.onnx", "mimi_decoder_int8.onnx", "text_conditioner.onnx", "tokenizer.model", "bundle.json"];
    for f in pocket {
        println!("cargo:rerun-if-changed=models/pocket/{f}");
    }
    if pocket.iter().all(|f| std::path::Path::new(&format!("models/pocket/{f}")).exists()) {
        println!("cargo:rustc-cfg=has_pocket");
    }
    tauri_build::build()
}
