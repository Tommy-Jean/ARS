// The voice and speech models ship inside the app. The libraries normally download from
// huggingface.co; every such request is redirected to the bundled copy, so nothing is ever
// fetched from the internet.
import { env } from "@huggingface/transformers";

const HF = /^https:\/\/huggingface\.co\/([^/]+\/[^/]+)\/resolve\/[^/]+\/(.+)$/;

/** Inside the ARS app (WebView2), helper threads can't start, so models run single-threaded there. */
export const IN_APP_ORIGIN = () => /tauri\.localhost$/.test(self.location.hostname) || self.location.protocol === "tauri:";

export function useLocalModels(opts: { blockOtherHosts: boolean }): void {
  const base = self.location.origin;
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = `${base}/models/`;
  env.useBrowserCache = false;
  if (env.backends.onnx.wasm) {
    env.backends.onnx.wasm.wasmPaths = `${base}/ort/`;
    const cores = navigator.hardwareConcurrency || 4;
    env.backends.onnx.wasm.numThreads = !self.crossOriginIsolated || IN_APP_ORIGIN() ? 1 : Math.max(1, Math.min(4, cores - 1));
  }
  const realFetch = self.fetch.bind(self);
  self.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const m = HF.exec(url);
    if (m) return realFetch(`${base}/models/${m[1]}/${m[2]}`, init);
    if (opts.blockOtherHosts && /^https?:/.test(url) && !url.startsWith(base)) {
      return Promise.reject(new Error(`ARS doesn't download anything: blocked ${url}`));
    }
    return realFetch(input, init);
  };
}
