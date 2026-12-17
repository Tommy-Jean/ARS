// Text to speech with Kokoro, running entirely on this PC.
import { KokoroTTS } from "kokoro-js";
import { useLocalModels } from "./local-models";

const fail = (error: string) => postMessage({ type: "error", error });
self.addEventListener("error", (e) => fail(`voice worker: ${e.message}`));
self.addEventListener("unhandledrejection", (e) => fail(`voice worker: ${String(e.reason)}`));

useLocalModels();

export const TTS_MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
let tts: Promise<KokoroTTS> | null = null;

function load(): Promise<KokoroTTS> {
  tts ??= KokoroTTS.from_pretrained(TTS_MODEL, {
    dtype: "q8",
    device: "wasm",
    progress_callback: (p: { status: string; file?: string; progress?: number }) => {
      if (p.status === "progress" && p.file?.endsWith(".onnx")) postMessage({ type: "progress", pct: Math.round(p.progress ?? 0) });
      if (p.status === "done" && p.file) postMessage({ type: "log", line: `${Math.round(performance.now())} ms: got ${p.file}` });
    },
  });
  return tts;
}

type Req = { type: "load" } | { type: "speak"; id: number; text: string; voice: string; speed: number };

// One sentence at a time, in order.
let chain: Promise<void> = Promise.resolve();

self.onmessage = (e: MessageEvent<Req>) => {
  const msg = e.data;
  if (msg.type === "load") {
    const t0 = performance.now();
    load().then(
      async (t) => {
        const loadMs = Math.round(performance.now() - t0);
        postMessage({ type: "log", line: `${Math.round(performance.now())} ms: model session ready` });
        const g0 = performance.now();
        await t.generate("Ready.", { voice: "bm_george" }); // warm up
        postMessage({ type: "ready", loadMs, warmMs: Math.round(performance.now() - g0), threads: self.crossOriginIsolated });
      },
      (err) => fail(String(err)),
    );
    return;
  }
  chain = chain.then(async () => {
    try {
      const t = await load();
      const g0 = performance.now();
      const audio = await t.generate(msg.text, { voice: msg.voice as "bm_george", speed: msg.speed });
      const samples = audio.audio as Float32Array;
      postMessage(
        { type: "audio", id: msg.id, samples, rate: audio.sampling_rate, genMs: Math.round(performance.now() - g0) },
        { transfer: [samples.buffer] },
      );
    } catch (err) {
      postMessage({ type: "audio-error", id: msg.id, error: String(err) });
    }
  });
};
