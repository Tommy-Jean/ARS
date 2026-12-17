// Text to speech with Kokoro, running entirely on this PC.
import { KokoroTTS } from "kokoro-js";
import { useLocalModels } from "./local-models";

useLocalModels();

export const TTS_MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
let tts: Promise<KokoroTTS> | null = null;

function load(): Promise<KokoroTTS> {
  tts ??= KokoroTTS.from_pretrained(TTS_MODEL, { dtype: "q8", device: "wasm" });
  return tts;
}

type Req = { type: "load" } | { type: "speak"; id: number; text: string; voice: string; speed: number };

// One sentence at a time, in order.
let chain: Promise<void> = Promise.resolve();

self.onmessage = (e: MessageEvent<Req>) => {
  const msg = e.data;
  if (msg.type === "load") {
    load().then(
      async (t) => {
        await t.generate("Ready.", { voice: "bm_george" }); // warm up
        postMessage({ type: "ready" });
      },
      (err) => postMessage({ type: "error", error: String(err) }),
    );
    return;
  }
  chain = chain.then(async () => {
    try {
      const t = await load();
      const audio = await t.generate(msg.text, { voice: msg.voice as "bm_george", speed: msg.speed });
      const samples = audio.audio as Float32Array;
      postMessage({ type: "audio", id: msg.id, samples, rate: audio.sampling_rate }, { transfer: [samples.buffer] });
    } catch (err) {
      postMessage({ type: "audio-error", id: msg.id, error: String(err) });
    }
  });
};
