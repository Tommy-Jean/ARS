// The microphone: listens for "Hey ARS" in the background and records questions.
// Everything runs on this PC: audio never leaves it, only the transcribed question does.
import { Segmenter, RATE } from "./vad";
import { matchWake } from "./wake";

export class Mic {
  wakeEnabled = true;
  onWake: (rest: string) => void = () => {};
  onLevel: (v: number) => void = () => {};
  onAsrState: (ready: boolean, detail?: string) => void = () => {};

  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private asr: Worker | null = null;
  private asrReady = false;
  private nextId = 1;
  private waiting = new Map<number, (t: string) => void>();
  private mode: "wake" | "question" = "wake";
  private wakeSeg = new Segmenter({ silenceMs: 450, maxMs: 6000, minSpeechMs: 300 });
  private qSeg = new Segmenter({ silenceMs: 1000, maxMs: 25000, minSpeechMs: 250 });
  private question: { resolve: (a: Float32Array | null) => void; timer: number; heard: boolean } | null = null;
  private busyWake = false;

  get running(): boolean {
    return !!this.stream;
  }

  loadRecognizer(): void {
    this.asr = new Worker(new URL("./asr.worker.ts", import.meta.url), { type: "module" });
    this.asr.onmessage = (e: MessageEvent) => {
      const m = e.data;
      if (m.type === "ready") {
        this.asrReady = true;
        this.onAsrState(true);
      } else if (m.type === "error") this.onAsrState(false, m.error);
      else if (m.type === "text") {
        this.waiting.get(m.id)?.(m.text);
        this.waiting.delete(m.id);
      }
    };
    this.asr.postMessage({ type: "load" });
  }

  /** Open the microphone (asks Windows for permission the first time). */
  async start(): Promise<void> {
    if (this.stream) return;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    this.ctx = new AudioContext({ sampleRate: RATE });
    await this.ctx.audioWorklet.addModule("/mic-worklet.js");
    const src = this.ctx.createMediaStreamSource(this.stream);
    const node = new AudioWorkletNode(this.ctx, "mic-frames");
    node.port.onmessage = (e: MessageEvent<Float32Array>) => this.frame(e.data);
    src.connect(node);
  }

  stop(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.ctx?.close();
    this.ctx = null;
  }

  transcribe(audio: Float32Array): Promise<string> {
    if (!this.asr) return Promise.resolve("");
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.asr!.postMessage({ type: "transcribe", id, audio }, [audio.buffer]);
    });
  }

  /** Record one question: ends after a second of silence. Null if nothing was said. */
  async listenQuestion(): Promise<string | null> {
    await this.start();
    if (!this.asrReady) throw new Error("Speech recognition is still loading. Try again in a moment, or type.");
    this.cancelQuestion();
    this.mode = "question";
    this.qSeg.reset();
    const audio = await new Promise<Float32Array | null>((resolve) => {
      const timer = window.setTimeout(() => this.finishQuestion(null), 8000); // nothing said
      this.question = { resolve, timer, heard: false };
    });
    this.mode = "wake";
    if (!audio) return null;
    const text = await this.transcribe(audio);
    return text.trim() || null;
  }

  /** Stop recording now and use what was said so far. */
  endQuestion(): void {
    if (this.question) this.finishQuestion(this.qSeg.flush());
  }

  cancelQuestion(): void {
    if (this.question) this.finishQuestion(null);
  }

  private finishQuestion(audio: Float32Array | null): void {
    const q = this.question;
    if (!q) return;
    this.question = null;
    clearTimeout(q.timer);
    this.qSeg.reset();
    q.resolve(audio);
  }

  private frame(f: Float32Array): void {
    let s = 0;
    for (let i = 0; i < f.length; i++) s += f[i] * f[i];
    this.onLevel(Math.min(1, Math.sqrt(s / f.length) * 8));

    if (this.mode === "question" && this.question) {
      const seg = this.qSeg.push(f);
      if (seg) this.finishQuestion(seg);
      return;
    }
    if (!this.wakeEnabled || !this.asrReady || this.busyWake) {
      this.wakeSeg.push(f);
      return;
    }
    const seg = this.wakeSeg.push(f);
    if (seg && seg.length <= RATE * 6) {
      this.busyWake = true;
      void this.transcribe(seg).then((text) => {
        this.busyWake = false;
        const m = matchWake(text);
        if (m.wake) this.onWake(m.rest);
      });
    }
  }
}
