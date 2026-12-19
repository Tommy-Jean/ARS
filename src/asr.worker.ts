// Speech recognition with Moonshine, running entirely on this PC.
import { pipeline } from "@huggingface/transformers";
import { useLocalModels } from "./local-models";

const fail = (error: string) => postMessage({ type: "error", error });
self.addEventListener("error", (e) => fail(`speech worker: ${e.message}`));
self.addEventListener("unhandledrejection", (e) => fail(`speech worker: ${String(e.reason)}`));

useLocalModels({ blockOtherHosts: true });

export const ASR_MODEL = "onnx-community/moonshine-base-ONNX";
type Asr = (audio: Float32Array) => Promise<unknown>;
let asr: Promise<Asr> | null = null;

function load(): Promise<Asr> {
  // Typed loosely on purpose: the full pipeline union type is too big for TypeScript.
  const make = pipeline as unknown as (task: string, model: string, opts: object) => Promise<Asr>;
  asr ??= make("automatic-speech-recognition", ASR_MODEL, {
    dtype: "q8",
    device: "wasm",
    // "basic" instead of the default "all": same transcripts, and on Linux (WebKitGTK) it cut the
    // set-up from ~300 s to ~210 s on a slow test machine (the warm-up from 84 s to 21 s).
    session_options: { graphOptimizationLevel: "basic" },
    progress_callback: (p: { status: string; file?: string; progress?: number }) => {
      if (p.status === "progress" && p.file?.endsWith(".onnx")) postMessage({ type: "progress", pct: Math.round(p.progress ?? 0) });
      if (p.status === "done" && p.file) postMessage({ type: "log", line: `${Math.round(performance.now())} ms: got ${p.file}` });
    },
  });
  return asr;
}

type Req = { type: "load" } | { type: "transcribe"; id: number; audio: Float32Array };

let chain: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<Req>) => {
  const msg = e.data;
  if (msg.type === "load") {
    const t0 = performance.now();
    load().then(
      async (p) => {
        const loadMs = Math.round(performance.now() - t0);
        postMessage({ type: "log", line: `${Math.round(performance.now())} ms: model session ready` });
        await p(new Float32Array(16000)); // warm up
        postMessage({ type: "ready", loadMs, threads: self.crossOriginIsolated });
      },
      (err) => fail(String(err)),
    );
    return;
  }
  chain = chain.then(async () => {
    const t0 = performance.now();
    try {
      const p = await load();
      const out = (await p(msg.audio)) as { text: string };
      postMessage({ type: "text", id: msg.id, text: (out.text ?? "").trim(), ms: Math.round(performance.now() - t0) });
    } catch (err) {
      postMessage({ type: "text", id: msg.id, text: "", error: String(err) });
    }
  });
};
