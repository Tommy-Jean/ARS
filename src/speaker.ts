// The voice: Kokoro on this PC, sentence by sentence. The next sentence is generated
// while the current one plays, and each sentence reports its real length so the pen
// can draw at the pace of the voice. Falls back to Windows' built-in voices.
import type { Voice } from "./choreo";

const TTS_MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";

export const VOICES = [
  { id: "bm_george", name: "George · British, calm (default)" },
  { id: "bm_fable", name: "Fable · British, lighter" },
  { id: "bf_emma", name: "Emma · British" },
  { id: "af_heart", name: "Heart · American" },
] as const;

type Item = {
  id: number;
  text: string;
  buffer?: AudioBuffer;
  failed?: boolean;
  watchdog?: number;
  onStart: (ms: number) => void;
  onEnd: () => void;
};

/** Give up on the local voice if it isn't ready by then (Windows voice takes over). */
const LOAD_TIMEOUT_MS = 90_000;
/** A sentence that's next in line but still not generated after this is spoken by Windows instead. */
const SENTENCE_TIMEOUT_MS = 8_000;

export class Speaker implements Voice {
  voice = "bm_george";
  speed = 1;
  state: "loading" | "ready" | "fallback" = "loading";
  onState: (s: Speaker["state"], detail?: string) => void = () => {};
  /** For the voice check: how long things took. */
  stats: { loadMs?: number; warmMs?: number; lastGenMs?: number; threads?: boolean; error?: string } = {};
  log: string[] = [];

  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private queue: Item[] = [];
  private playing: { item: Item; src?: AudioBufferSourceNode } | null = null;
  private nextId = 1;
  private scratch = new Float32Array(1024);

  /** Kokoro: phonemes and voice style here, the model itself runs natively in the app (Rust). */
  private tts: { generate(text: string, o: { voice: string; speed: number }): Promise<{ audio: Float32Array; sampling_rate: number }> } | null = null;
  private chain: Promise<void> = Promise.resolve();

  load(): void {
    const giveUp = window.setTimeout(
      () => this.state === "loading" && this.fallback(`the voice didn't load within ${LOAD_TIMEOUT_MS / 1000} s`),
      LOAD_TIMEOUT_MS,
    );
    void (async () => {
      const t0 = performance.now();
      try {
        if (!("__TAURI_INTERNALS__" in window)) throw new Error("the natural voice runs in the desktop app");
        const { invoke } = await import("@tauri-apps/api/core");
        if (!(await invoke<boolean>("tts_available"))) throw new Error("the voice model isn't in this build");
        const [{ KokoroTTS }, { AutoTokenizer }, { useLocalModels }] = await Promise.all([
          import("kokoro-js"),
          import("@huggingface/transformers"),
          import("./local-models"),
        ]);
        useLocalModels({ blockOtherHosts: false });
        const tokenizer = await AutoTokenizer.from_pretrained(TTS_MODEL);
        this.log.push(`voice ${Math.round(performance.now())} ms: phonemes and tokenizer ready`);
        // Kokoro's own pipeline, with the model call handed to the app's native ONNX Runtime.
        const native = async (inputs: { input_ids: { data: BigInt64Array }; style: { data: Float32Array }; speed: { data: Float32Array } }) => {
          const buf = await invoke<ArrayBuffer>("tts_run", {
            ids: Array.from(inputs.input_ids.data, Number),
            style: Array.from(inputs.style.data),
            speed: inputs.speed.data[0],
          });
          return { waveform: { data: new Float32Array(buf) } };
        };
        const Ctor = KokoroTTS as unknown as new (model: unknown, tokenizer: unknown) => NonNullable<Speaker["tts"]>;
        this.tts = new Ctor(native, tokenizer);
        const warmMs = await invoke<number>("tts_warm");
        this.log.push(`voice ${Math.round(performance.now())} ms: native model ready (${warmMs} ms)`);
        clearTimeout(giveUp);
        if (this.state === "fallback") return;
        this.state = "ready";
        this.stats = { ...this.stats, loadMs: Math.round(performance.now() - t0), warmMs, threads: true };
        this.onState("ready");
      } catch (e) {
        clearTimeout(giveUp);
        this.fallback(e instanceof Error ? e.message : String(e));
      }
    })();
  }

  /** Generate sentences one at a time, in order (the next one while the current one plays). */
  private generate(text: string): Promise<{ samples: Float32Array; rate: number; genMs: number }> {
    const run = this.chain.then(async () => {
      const t0 = performance.now();
      const out = await this.tts!.generate(text, { voice: this.voice, speed: this.speed });
      const genMs = Math.round(performance.now() - t0);
      this.stats.lastGenMs = genMs;
      return { samples: out.audio, rate: out.sampling_rate, genMs };
    });
    this.chain = run.then(() => undefined, () => undefined);
    return run;
  }

  private fallback(detail: string): void {
    if (this.state === "fallback") return;
    console.warn("ARS voice: using Windows voices:", detail);
    this.stats.error = detail;
    this.state = "fallback";
    this.onState("fallback", detail);
    for (const i of this.queue) if (!i.buffer) i.failed = true;
    this.pump();
  }

  private audio(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  /** Call from a click: lets audio play even under strict autoplay rules. */
  unlock(): void {
    this.audio();
  }

  say(text: string, onStart: (ms: number) => void, onEnd: () => void): void {
    const item: Item = { id: this.nextId++, text, onStart, onEnd };
    this.queue.push(item);
    // Only use the natural voice once it's ready: an answer must never wait on it loading.
    if (this.tts && this.state === "ready") {
      this.generate(text).then(
        (a) => {
          if (item.failed || !this.queue.includes(item)) return;
          clearTimeout(item.watchdog);
          const buf = this.audio().createBuffer(1, a.samples.length, a.rate);
          buf.copyToChannel(a.samples as Float32Array<ArrayBuffer>, 0);
          item.buffer = buf;
          this.pump();
        },
        () => {
          item.failed = true;
          this.pump();
        },
      );
    } else item.failed = true;
    this.pump();
  }

  private pump(): void {
    if (this.playing) return;
    const item = this.queue[0];
    if (!item) return;
    if (!item.buffer && !item.failed && item.watchdog === undefined) {
      item.watchdog = window.setTimeout(() => {
        if (!item.buffer) {
          item.failed = true;
          this.pump();
        }
      }, SENTENCE_TIMEOUT_MS);
    }
    if (item.buffer) {
      clearTimeout(item.watchdog);
      const ctx = this.audio();
      const src = ctx.createBufferSource();
      src.buffer = item.buffer;
      src.connect(this.analyser!);
      this.playing = { item, src };
      src.onended = () => this.done(item);
      src.start();
      item.onStart(Math.round(item.buffer.duration * 1000));
    } else if (item.failed) {
      this.playing = { item };
      this.systemSay(item);
    }
  }

  private done(item: Item): void {
    if (this.playing?.item !== item) return;
    this.playing = null;
    this.queue.shift();
    item.onEnd();
    this.pump();
  }

  /** Windows' own voice, when Kokoro isn't available. */
  private systemSay(item: Item): void {
    const est = Math.round(((item.text.split(/\s+/).length / 2.7) * 1000) / this.speed);
    if (typeof speechSynthesis === "undefined") {
      item.onStart(est);
      setTimeout(() => this.done(item), est);
      return;
    }
    const u = new SpeechSynthesisUtterance(item.text);
    u.rate = this.speed;
    u.onstart = () => item.onStart(est);
    u.onend = () => this.done(item);
    u.onerror = () => this.done(item);
    speechSynthesis.speak(u);
  }

  get speaking(): boolean {
    return !!this.playing || this.queue.length > 0;
  }

  /** Loudness of what's playing right now, 0..1 (drives the orb). */
  level(): number {
    if (!this.analyser || !this.playing?.src) return this.playing ? 0.35 : 0;
    this.analyser.getFloatTimeDomainData(this.scratch);
    let s = 0;
    for (const v of this.scratch) s += v * v;
    return Math.min(1, Math.sqrt(s / this.scratch.length) * 5);
  }

  /** Generate one sentence without playing it (the voice check). */
  synthesize(text: string): Promise<{ samples: Float32Array; rate: number; genMs: number }> {
    if (!this.tts || this.state !== "ready") return Promise.reject(new Error(`the natural voice is ${this.state}`));
    return this.generate(text);
  }

  stop(): void {
    const playing = this.playing;
    for (const i of this.queue) clearTimeout(i.watchdog);
    this.queue = [];
    this.playing = null;
    try {
      playing?.src?.stop();
    } catch {
      /* already stopped */
    }
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
  }
}
