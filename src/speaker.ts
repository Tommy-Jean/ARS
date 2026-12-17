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
  onStart: (ms: number) => void;
  onEnd: () => void;
};

export class Speaker implements Voice {
  voice = "bm_george";
  speed = 1;
  state: "loading" | "ready" | "fallback" = "loading";
  onState: (s: Speaker["state"], detail?: string) => void = () => {};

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
    const slow = window.setTimeout(() => this.state === "loading" && this.onState("loading", "still warming up…"), 8000);
    this.worker.onmessage = (e: MessageEvent) => {
      const m = e.data;
      if (m.type === "ready") {
        clearTimeout(slow);
        this.state = "ready";
        this.onState("ready");
      } else if (m.type === "error") {
        clearTimeout(slow);
        this.fallback(m.error);
      } else if (m.type === "audio") {
        const item = this.queue.find((i) => i.id === m.id);
        if (item) {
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
    this.worker.onerror = (e) => this.fallback(e.message);
    this.worker.postMessage({ type: "load" });
  }

  private fallback(detail: string): void {
    if (this.state === "fallback") return;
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
    if (this.worker && this.state !== "fallback") {
      this.worker.postMessage({ type: "speak", id: item.id, text, voice: this.voice, speed: this.speed });
    } else item.failed = true;
    this.pump();
  }

  private pump(): void {
    if (this.playing) return;
    const item = this.queue[0];
    if (!item) return;
    if (item.buffer) {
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

  stop(): void {
    const playing = this.playing;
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
