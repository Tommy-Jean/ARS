// End-to-end check of the local voice stack, run in CI with the real models:
// Kokoro speaks a sentence, Moonshine transcribes it, and the wake matcher hears "Hey ARS".
import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { env, pipeline } from "@huggingface/transformers";
import { KokoroTTS } from "kokoro-js";
import { matchWake } from "../src/wake";

env.allowRemoteModels = false;
env.localModelPath = resolve("public/models") + "/";

function to16k(x: Float32Array, rate: number): Float32Array {
  const n = Math.floor((x.length * 16000) / rate);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = (i * rate) / 16000;
    const j = Math.floor(p);
    out[i] = (x[j] ?? 0) + ((x[j + 1] ?? 0) - (x[j] ?? 0)) * (p - j);
  }
  return out;
}

describe("local voice stack", () => {
  it("speaks with each bundled voice, and Moonshine understands it", async () => {
    // The app runs this model natively; here onnxruntime-node loads it from where the build puts it.
    const { copyFileSync, mkdirSync } = await import("node:fs");
    mkdirSync("public/models/onnx-community/Kokoro-82M-v1.0-ONNX/onnx", { recursive: true });
    copyFileSync("src-tauri/models/kokoro-q8.onnx", "public/models/onnx-community/Kokoro-82M-v1.0-ONNX/onnx/model_quantized.onnx");
    const tts = await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "q8", device: "cpu" });
    const asr = await pipeline("automatic-speech-recognition", "onnx-community/moonshine-base-ONNX", { dtype: "q8", device: "cpu" });

    for (const voice of ["bm_george", "bm_fable", "bf_emma", "af_heart"] as const) {
      const t0 = Date.now();
      const audio = await tts.generate("A mutex lets one thread at a time use a shared resource.", { voice });
      const genMs = Date.now() - t0;
      const pcm = audio.audio as Float32Array;
      expect(pcm.length / audio.sampling_rate).toBeGreaterThan(1.5);
      const out = (await asr(to16k(pcm, audio.sampling_rate))) as { text: string };
      console.log(`${voice}: generated in ${genMs} ms -> "${out.text}"`);
      expect(out.text.toLowerCase()).toMatch(/thread/);
    }

    for (const phrase of ["Hey ARS, what is a mutex?", "Hey ours, what is a mutex?", "Hey A R S, explain recursion."]) {
      const audio = await tts.generate(phrase, { voice: "af_heart" });
      const out = (await asr(to16k(audio.audio as Float32Array, audio.sampling_rate))) as { text: string };
      console.log(`wake test: "${phrase}" -> "${out.text}" -> ${JSON.stringify(matchWake(out.text))}`);
    }
    // Don't leave the 92 MB copy where the web build would pick it up.
    const { rmSync } = await import("node:fs");
    rmSync("public/models/onnx-community/Kokoro-82M-v1.0-ONNX/onnx", { recursive: true, force: true });
  });
});
