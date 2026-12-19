// The voice: Kokoro on this PC, sentence by sentence. The next sentence is generated
// while the current one plays, and each sentence reports its real length so the pen
// can draw at the pace of the voice. If unavailable, captions and drawings continue without a surprise voice change.
import type { Voice } from "./choreo";

import { DEFAULT_ENGINE, engineById } from "./tts-engines";

/** The default engine's voices (kept for older imports). */
export const VOICES = engineById(DEFAULT_ENGINE).voices;

type Item = {
  id: number;
  text: string;
  buffer?: AudioBuffer;
  failed?: boolean;
  watchdog?: number;
  onStart: (ms: number) => void;
  onEnd: () => void;
};

/** Give up on the local voice if it isn't ready by then. */
const LOAD_TIMEOUT_MS = 90_000;
/** A sentence that's next in line but still not generated after this is advanced via captions instead. */
const SENTENCE_TIMEOUT_MS = 18_000;

export class Speaker implements Voice {
  /** Which voice engine (tts-engines.ts). Only Kokoro exists today. */
  engine = DEFAULT_ENGINE;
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
  private playing: { item: Item; src?: AudioBufferSourceNode; timer?: number; endsAt?: number } | null = null;
  /** Paused by "wait" / "hold on": audio is suspended and the sentence timer stopped. */
  private pausedLeft: number | null = null;
  /** Recently spoken sentences, so "say that again" replays them instantly with no new voice work. */
  private cache = new Map<string, AudioBuffer>();
  private cacheKey(text: string): string { return `${this.engine}|${this.voice}|${this.speed}|${text}`; }
  private remember(text: string, buf: AudioBuffer): void {
    const k = this.cacheKey(text);
    this.cache.delete(k);
    this.cache.set(k, buf);
    while (this.cache.size > 40) this.cache.delete(this.cache.keys().next().value!);
  }
  private generationBusy = false;
  private generationStalled = false;
  private nextId = 1;
  private scratch = new Float32Array(1024);

  /** Short "first words" in the current voice, made ahead of time so they play instantly. */
  private fillers = new Map<string, AudioBuffer[]>();
  private lastFiller = -1;

  /** Kokoro: phonemes and voice style here, the model itself runs natively in the app (Rust). */
  private tts: { generate(text: string, o: { voice: string; speed: number }): Promise<{ audio: Float32Array; sampling_rate: number }> } | null = null;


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
        const tokenizer = await AutoTokenizer.from_pretrained(engineById(this.engine).model);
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

        this.state = "ready";
        this.stats = { ...this.stats, loadMs: Math.round(performance.now() - t0), warmMs, threads: true };
        this.onState("ready");
        this.pump();
      } catch (e) {
        clearTimeout(giveUp);
        this.fallback(e instanceof Error ? e.message : String(e));
      }
    })();
  }

  /** At most one native synthesis in flight, including after cancellation. */
  private async generate(text: string): Promise<{ samples: Float32Array; rate: number; genMs: number }> {
    if (this.generationBusy) throw new Error("Natural voice is busy");
    this.generationBusy = true;
    try {
      const t0 = performance.now();
      // Bound input length: Kokoro is a sentence model, not a long-form narrator.
      const chunks: string[] = [];
      let part = "";
      for (const word of text.split(/\s+/)) {
        if (part && part.length + word.length > 180) { chunks.push(part); part = ""; }
        part += (part ? " " : "") + word;
      }
      if (part) chunks.push(part);
      const pcm: Float32Array[] = [];
      let rate = 24000;
      for (const chunk of chunks) {
        if (this.generationStalled) throw new Error("Voice synthesis timed out");
        const out = await this.tts!.generate(chunk, { voice: this.voice, speed: this.speed });
        if (!out.audio.length || !Number.isFinite(out.sampling_rate)) throw new Error("Invalid natural voice audio");
        pcm.push(out.audio); rate = out.sampling_rate;
      }
      const samples = new Float32Array(pcm.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of pcm) { samples.set(p, at); at += p.length; }
      const genMs = Math.round(performance.now() - t0);
      this.stats.lastGenMs = genMs;
      return { samples, rate, genMs };
    } finally {
      this.generationBusy = false;
      this.generationStalled = false;
    }
  }

  private prefetch(): void {
    if (this.generationBusy || !this.tts || this.state !== "ready") return;
    let cached = false;
    for (const i of this.queue) {
      const hit = !i.buffer && !i.failed && i.text ? this.cache.get(this.cacheKey(i.text)) : undefined;
      if (hit) { i.buffer = hit; clearTimeout(i.watchdog); cached = true; }
    }
    // A sentence it already made ("say that again"): play it now, don't wait for the watchdog.
    if (cached && !this.playing && this.pausedLeft === null) { this.pump(); return; }
    const item = this.queue.slice(0, 2).find(i => !i.failed && !i.buffer && this.playing?.item !== i);
    if (!item) return;
    void this.generate(item.text).then(a => {
      if (item.failed || !this.queue.includes(item)) return;
      const buf = this.audio().createBuffer(1, a.samples.length, a.rate);
      buf.copyToChannel(a.samples as Float32Array<ArrayBuffer>, 0);
      item.buffer = buf;
      this.remember(item.text, buf);
      clearTimeout(item.watchdog);
    }).catch(e => {
      item.failed = true;
      this.stats.error = String(e);
    }).finally(() => this.pump());
  }

  private fallback(detail: string): void {
    if (this.state === "fallback") return;
    console.warn("ARS natural voice unavailable; continuing with captions:", detail);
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
    if (this.ctx.state === "suspended" && this.pausedLeft === null) void this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  /** Call from a click: lets audio play even under strict autoplay rules. */
  unlock(): void {
    this.audio();
  }

  say(text: string, onStart: (ms: number) => void, onEnd: () => void): void {
    const item: Item = { id: this.nextId++, text, onStart, onEnd };
    this.queue.push(item);
    if (!this.tts || this.state !== "ready") item.failed = true;
    this.pump();
  }

  private pump(): void {
    if (this.pausedLeft !== null) { this.prefetch(); return; }
    if (!this.playing) {
      const item = this.queue[0];
      if (!item) return;
      if (this.generationStalled && !item.buffer) item.failed = true;
      if (!item.buffer && !item.failed && item.watchdog === undefined) {
        item.watchdog = window.setTimeout(() => {
          if (!item.buffer && this.queue.includes(item)) {
            item.failed = true;
            this.generationStalled = this.generationBusy;
            this.stats.error = "Natural voice timed out; continuing with captions";
            this.pump();
          }
        }, SENTENCE_TIMEOUT_MS);
      }
      if (item.buffer || item.failed) {
        clearTimeout(item.watchdog);
        const play: NonNullable<Speaker["playing"]> = { item };
        this.playing = play;
        const estimate = Math.min(30_000, Math.max(750, Math.round(item.text.split(/\s+/).length / 2.7 * 1000 / this.speed)));
        let duration = estimate;
        if (item.buffer) {
          try {
            const src = this.audio().createBufferSource();
            src.buffer = item.buffer;
            src.connect(this.analyser!);
            play.src = src;
            duration = Math.round(item.buffer.duration * 1000);
            src.onended = () => this.done(item);
            src.start();
          } catch (e) {
            this.stats.error = String(e);
            play.src = undefined;
            item.failed = true;
            duration = estimate;
          }
        }
        // Neither Web Audio nor OS speech events are required to make progress.
        const limit = duration + (play.src ? 3000 : 0);
        play.endsAt = performance.now() + limit;
        play.timer = window.setTimeout(() => this.done(item), limit);
        try { item.onStart(duration); } catch (e) { console.warn("ARS sentence callback", e); }
      }
    }
    this.prefetch();
  }

  private done(item: Item): void {
    if (this.playing?.item !== item) return;
    const play = this.playing;
    this.playing = null;
    clearTimeout(play.timer);
    try { play.src?.stop(); } catch { /* already ended */ }
    this.queue.shift();
    try { item.onEnd(); } catch (e) { console.warn("ARS sentence callback", e); }
    this.pump();
  }

  /** True if the current sentence is being presented silently with captions. */
  get captionsOnly(): boolean { return !!this.playing && !this.playing.src; }

  get paused(): boolean {
    return this.pausedLeft !== null;
  }

  /** "Wait" / "hold on": freeze the voice mid-sentence, keep the place. */
  pause(): void {
    if (this.pausedLeft !== null) return;
    const play = this.playing;
    this.pausedLeft = play?.endsAt ? Math.max(0, play.endsAt - performance.now()) : 0;
    if (play) clearTimeout(play.timer);
    if (this.ctx && this.ctx.state === "running") void this.ctx.suspend().catch(() => {});
  }

  /** "Go": carry on from exactly where it stopped. */
  resume(): void {
    if (this.pausedLeft === null) return;
    const left = this.pausedLeft;
    this.pausedLeft = null;
    if (this.ctx && this.ctx.state === "suspended") void this.ctx.resume().catch(() => {});
    const play = this.playing;
    if (play) {
      const item = play.item;
      play.endsAt = performance.now() + left;
      play.timer = window.setTimeout(() => this.done(item), left);
    }
    this.pump();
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

  private fillerKey(): string {
    return `${this.voice}|${this.speed}`;
  }

  /**
   * Make the short first-word clips in the current voice. Runs only while nothing else is
   * being said or generated, so it never delays a real answer.
   */
  async prepareFillers(phrases: string[]): Promise<void> {
    const key = this.fillerKey();
    if (this.fillers.get(key)?.length === phrases.length) return;
    const made: AudioBuffer[] = [];
    for (const phrase of phrases) {
      for (let waited = 0; this.queue.length || this.generationBusy; waited++) {
        if (waited > 600) return;
        await new Promise((r) => setTimeout(r, 250));
      }
      if (!this.tts || this.state !== "ready" || key !== this.fillerKey()) return;
      try {
        const a = await this.generate(phrase);
        const buf = this.audio().createBuffer(1, a.samples.length, a.rate);
        buf.copyToChannel(a.samples as Float32Array<ArrayBuffer>, 0);
        made.push(buf);
        this.fillers.set(key, made.slice());
      } catch {
        /* skip this one */
      }
      this.pump();
    }
  }

  /** Play one first-word clip right now, ahead of the answer. False if none is ready. */
  filler(): boolean {
    const clips = this.fillers.get(this.fillerKey());
    if (!clips?.length || this.playing || this.queue.length || this.state !== "ready") return false;
    let i = Math.floor(Math.random() * clips.length);
    if (clips.length > 1 && i === this.lastFiller) i = (i + 1) % clips.length;
    this.lastFiller = i;
    this.queue.push({ id: this.nextId++, text: "", buffer: clips[i], onStart: () => {}, onEnd: () => {} });
    this.pump();
    return true;
  }

  /** Generate one sentence without playing it (the voice check). */
  synthesize(text: string): Promise<{ samples: Float32Array; rate: number; genMs: number }> {
    if (!this.tts || this.state !== "ready") return Promise.reject(new Error(`the natural voice is ${this.state}`));
    let timeout: number;
    const deadline = new Promise<never>((_, reject) => { timeout = window.setTimeout(() => {
      this.generationStalled = this.generationBusy;
      reject(new Error("Natural voice timed out"));
    }, SENTENCE_TIMEOUT_MS); });
    // Wait for anything already being generated (e.g. the first-word clips) instead of failing.
    const run = (async () => {
      for (let i = 0; this.generationBusy && i < 60; i++) await new Promise((r) => setTimeout(r, 100));
      return this.generate(text);
    })();
    return Promise.race([run, deadline]).finally(() => {
      clearTimeout(timeout); this.pump();
    });
  }

  stop(): void {
    if (this.pausedLeft !== null) {
      this.pausedLeft = null;
      if (this.ctx && this.ctx.state === "suspended") void this.ctx.resume().catch(() => {});
    }
    const playing = this.playing;
    for (const i of this.queue) clearTimeout(i.watchdog);
    this.queue = [];
    this.playing = null;
    clearTimeout(playing?.timer);
    try {
      playing?.src?.stop();
    } catch {
      /* already stopped */
    }

  }
}
