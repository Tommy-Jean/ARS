// The voice and speech models ship inside the app (public/models, public/ort).
// The libraries normally download from huggingface.co; every such request is
// redirected to the bundled copy, so nothing is ever fetched from the internet.
import { env } from "@huggingface/transformers";

const HF = /^https:\/\/huggingface\.co\/([^/]+\/[^/]+)\/resolve\/[^/]+\/(.+)$/;

export function useLocalModels(): void {
  const base = self.location.origin;
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = `${base}/models/`;
  env.useBrowserCache = false;
  if (env.backends.onnx.wasm) {
    env.backends.onnx.wasm.wasmPaths = `${base}/ort/`;
    env.backends.onnx.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1)) : 1;
  }
  const realFetch = self.fetch.bind(self);
  self.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const m = HF.exec(url);
    if (m) return realFetch(`${base}/models/${m[1]}/${m[2]}`, init);
    if (/^https?:/.test(url) && !url.startsWith(base)) {
      return Promise.reject(new Error(`ARS doesn't download anything: blocked ${url}`));
    }
    return realFetch(input, init);
  };
}
