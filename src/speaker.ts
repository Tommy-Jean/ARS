// The voice: Kokoro on this PC, sentence by sentence. The next sentence is generated
// while the current one plays, and each sentence reports its real length so the pen
// can draw at the pace of the voice. Falls back to Windows' built-in voices.
import type { Voice } from "./choreo";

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

  private worker: Worker | null = null;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private queue: Item[] = [];
  private playing: { item: Item; src?: AudioBufferSourceNode } | null = null;
  private nextId = 1;
  private scratch = new Float32Array(1024);

  load(): void {
    try {
      this.worker = new Worker(new URL("./tts.worker.ts", import.meta.url), { type: "module" });
    } catch (e) {
      this.fallback(String(e));
      return;
    }
    const giveUp = window.setTimeout(
      () => this.state === "loading" && this.fallback(`the voice didn't load within ${LOAD_TIMEOUT_MS / 1000} s`),
      LOAD_TIMEOUT_MS,
    );
    this.worker.onmessage = (e: MessageEvent) => {
      const m = e.data;
      if (m.type === "log") {
        this.log.push(`voice ${m.line}`);
      } else if (m.type === "progress") {
        if (this.state === "loading") this.onState("loading", `${m.pct}%`);
      } else if (m.type === "ready") {
        clearTimeout(giveUp);
        if (this.state === "fallback") return;
        this.state = "ready";
        this.stats = { ...this.stats, loadMs: m.loadMs, warmMs: m.warmMs, threads: m.threads };
        this.onState("ready");
      } else if (m.type === "error") {
        clearTimeout(giveUp);
        this.fallback(m.error);
      } else if (m.type === "audio") {
        this.stats.lastGenMs = m.genMs;
        const item = this.queue.find((i) => i.id === m.id);
        if (item && !item.failed) {
          clearTimeout(item.watchdog);
          const ctx = this.audio();
          const buf = ctx.createBuffer(1, m.samples.length, m.rate);
          buf.copyToChannel(m.samples, 0);
          item.buffer = buf;
          this.pump();
        }
      } else if (m.type === "audio-error") {
        const item = this.queue.find((i) => i.id === m.id);
        if (item) {
          item.failed = true;
          this.pump();
        }
      }
    };
    this.worker.onerror = (e) => this.fallback(e.message || "the voice worker failed to start");
    this.worker.onmessageerror = () => this.fallback("the voice worker sent an unreadable message");
    this.worker.postMessage({ type: "load" });
  }

  private fallback(detail: string): void {
    if (this.state === "fallback") return;
    console.warn("ARS voice: using Windows voices:", detail);
    this.stats.error = detail;
    this.state = "fallback";
    this.worker?.terminate();
    this.worker = null;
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
    // Only use the local voice once it's ready: an answer must never wait on it loading.
    if (this.worker && this.state === "ready") {
      this.worker.postMessage({ type: "speak", id: item.id, text, voice: this.voice, speed: this.speed });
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
    const w = this.worker;
    if (!w || this.state !== "ready") return Promise.reject(new Error(`the local voice is ${this.state}`));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        w.removeEventListener("message", on);
        reject(new Error("the voice took over 20 s for one sentence"));
      }, 20_000);
      const on = (e: MessageEvent) => {
        if (e.data.id !== id) return;
        clearTimeout(timer);
        w.removeEventListener("message", on);
        if (e.data.type === "audio") resolve({ samples: e.data.samples, rate: e.data.rate, genMs: e.data.genMs });
        else reject(new Error(e.data.error));
      };
      w.addEventListener("message", on);
      w.postMessage({ type: "speak", id, text, voice: this.voice, speed: this.speed });
    });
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
