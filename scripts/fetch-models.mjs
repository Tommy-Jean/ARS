// Puts the voice (Kokoro) and speech-recognition (Moonshine) models, plus the ONNX
// runtime they run on, into public/ so they ship inside the app. Run once before
// `npx tauri dev` or a build: `npm run models`. Skips files that are already there.
import { createRequire } from "node:module";
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const OUT = "public/models";
const HF = "https://huggingface.co";

// Small files the webview needs (tokenizers, configs) and the speech recognizer, which runs in the webview.
const MODELS = {
  "onnx-community/Kokoro-82M-v1.0-ONNX": ["config.json", "tokenizer.json", "tokenizer_config.json"],
  "onnx-community/moonshine-base-ONNX": [
    "config.json", "generation_config.json", "preprocessor_config.json", "tokenizer.json", "tokenizer_config.json",
    "special_tokens_map.json", "onnx/encoder_model_quantized.onnx", "onnx/decoder_model_merged_quantized.onnx",
  ],
};
const VOICES = ["bm_george", "bm_fable", "bf_emma", "af_heart"];

const have = (p) => existsSync(p) && statSync(p).size > 0;

async function download(url, dest) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { redirect: "follow" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
      return;
    } catch (e) {
      if (attempt === 3) throw new Error(`Couldn't download ${url}: ${e.message}`);
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

for (const [repo, files] of Object.entries(MODELS)) {
  for (const f of files) {
    const dest = join(OUT, repo, f);
    if (have(dest)) continue;
    process.stdout.write(`downloading ${repo}/${f} … `);
    await download(`${HF}/${repo}/resolve/main/${f}`, dest);
    console.log(`${(statSync(dest).size / 1e6).toFixed(1)} MB`);
  }
}

// The voice model itself runs natively, so it is compiled into the app (src-tauri/models), not served to the webview.
{
  const dest = "src-tauri/models/kokoro-q8.onnx";
  if (!have(dest)) {
    process.stdout.write("downloading Kokoro voice model (native) … ");
    await download(`${HF}/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/onnx/model_quantized.onnx`, dest);
    console.log(`${(statSync(dest).size / 1e6).toFixed(1)} MB`);
  }
}

// Pocket TTS (Kyutai, CC BY 4.0; ONNX export by KevinAHM): the default voice, also compiled into
// the app. ~125 MB. The voices themselves (Jean, Michael) are small files in src-tauri/voices.
{
  const repo = "KevinAHM/pocket-tts-onnx";
  const files = ["flow_lm_main_int8.onnx", "flow_lm_flow_int8.onnx", "mimi_decoder_int8.onnx", "text_conditioner.onnx", "tokenizer.model", "bundle.json"];
  for (const f of files) {
    const dest = join("src-tauri/models/pocket", f);
    if (have(dest)) continue;
    process.stdout.write(`downloading Pocket voice ${f} … `);
    await download(`${HF}/${repo}/resolve/main/onnx/english_2026-04/${f}`, dest);
    console.log(`${(statSync(dest).size / 1e6).toFixed(1)} MB`);
  }
}

// Kokoro's voices ship inside the kokoro-js npm package.
const kokoroDir = dirname(dirname(require.resolve("kokoro-js")));
for (const v of VOICES) {
  const dest = join(OUT, "onnx-community/Kokoro-82M-v1.0-ONNX/voices", `${v}.bin`);
  mkdirSync(dirname(dest), { recursive: true });
  if (!have(dest)) copyFileSync(join(kokoroDir, "voices", `${v}.bin`), dest);
}

// The ONNX runtime's WebAssembly files, from the copy transformers.js actually uses.
const tRequire = createRequire(require.resolve("@huggingface/transformers"));
const ortDist = dirname(tRequire.resolve("onnxruntime-web"));
mkdirSync("public/ort", { recursive: true });
for (const f of readdirSync(ortDist)) {
  if (/^ort-wasm-simd-threaded(\.jsep)?\.(wasm|mjs)$/.test(f) && !have(join("public/ort", f))) {
    copyFileSync(join(ortDist, f), join("public/ort", f));
  }
}
console.log("models ready in public/models and public/ort");
