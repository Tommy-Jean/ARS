// The microphone: listens for "Hey ARS" in the background and records questions.
// Everything runs on this PC: audio never leaves it, only the transcribed question does.
import { Segmenter, RATE } from "./vad";
import { matchWake } from "./wake";

export class Mic {
  wakeEnabled = true;
  onWake: (rest: string) => void = () => {};
  onLevel: (v: number) => void = () => {};
  onAsrState: (ready: boolean, detail?: string) => void = () => {};
  onAsrProgress: (pct: number) => void = () => {};
  /** What the microphone is doing, for the test log. */
  onDebug: (msg: string) => void = () => {};
  /** For the voice check. */
  stats: { loadMs?: number; lastMs?: number; threads?: boolean; error?: string } = {};
  log: string[] = [];

  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private asr: Worker | null = null;
  private asrReady = false;
  private nextId = 1;
  private waiting = new Map<number, (t: string) => void>();
  private mode: "wake" | "question" = "wake";
  private wakeSeg = new Segmenter({ silenceMs: 450, maxMs: 6000, minSpeechMs: 300 });
  // 1.6 s of quiet ends a question: at 1 s, a pause mid-sentence cut Tommy off ("open a YouTube video on…").
  private qSeg = new Segmenter({ silenceMs: 1600, maxMs: 25000, minSpeechMs: 250 });
  private question: { resolve: (a: Float32Array | null) => void; timer: number; heard: boolean } | null = null;
  private busyWake = false;
  /** Conversation mode: every utterance goes to `conv` (talking over ARS, follow-ups). */
  private convSeg = new Segmenter({ silenceMs: 700, maxMs: 15000, minSpeechMs: 350 });
  private conv: ((text: string) => void) | null = null;
  private convBusy = false;
  /** A recording that finished while the last one was still being transcribed (used to be dropped). */
  private convNext: Float32Array | null = null;
  /** While ARS is talking: speech must be clearly louder than its own voice leaking in. */
  strict = false;

  get conversing(): boolean {
    return !!this.conv;
  }

  /** Keep the microphone open and hand over everything said (until stopConversation). */
  startConversation(on: (text: string) => void): void {
    if (!this.asrReady) return;
    this.conv = on;
    this.convSeg.reset();
  }

  stopConversation(): void {
    this.conv = null;
    this.convNext = null;
    this.convSeg.reset();
  }

  /** Throw away what was being recorded (ARS's own voice) and listen afresh. */
  restartConversation(): void {
    this.convSeg.reset();
  }

  /** Someone is speaking right now (an utterance is being recorded). */
  get hearing(): boolean {
    return this.conv ? this.convSeg.active : this.mode === "question" && !!this.question?.heard;
  }

  get running(): boolean {
    return !!this.stream;
  }

  get recognizerReady(): boolean {
    return this.asrReady;
  }

  loadRecognizer(): void {
    let settled = false;
    const failed = (detail: string) => {
      if (settled) return;
      settled = true;
      console.warn("ARS speech recognition unavailable:", detail);
      this.stats.error = detail;
      this.asr?.terminate();
      this.asr = null;
      for (const r of this.waiting.values()) r("");
      this.waiting.clear();
      this.onAsrState(false, detail);
    };
    // Windows (WebView2) sets the recognizer up in seconds. Linux (WebKitGTK) compiles it far more
    // slowly: 1 to 4 minutes after each start, depending on the CPU. Don't give up on it there.
    const limitS = /Windows/i.test(navigator.userAgent) ? 90 : 600;
    const giveUp = window.setTimeout(() => failed(`it didn't load within ${limitS} s`), limitS * 1000);
    try {
      this.asr = new Worker(new URL("./asr.worker.ts", import.meta.url), { type: "module" });
    } catch (e) {
      clearTimeout(giveUp);
      failed(String(e));
      return;
    }
    this.asr.onmessage = (e: MessageEvent) => {
      const m = e.data;
      if (m.type === "log") this.log.push(`ears ${m.line}`);
      else if (m.type === "progress") this.onAsrProgress(m.pct);
      else if (m.type === "ready") {
        clearTimeout(giveUp);
        if (settled) return;
        settled = true;
        this.asrReady = true;
        this.stats = { ...this.stats, loadMs: m.loadMs, threads: m.threads };
        this.onAsrState(true);
      } else if (m.type === "error") {
        clearTimeout(giveUp);
        failed(m.error);
      } else if (m.type === "text") {
        this.stats.lastMs = m.ms;
        this.waiting.get(m.id)?.(m.text);
        this.waiting.delete(m.id);
      }
    };
    this.asr.onerror = (e) => {
      clearTimeout(giveUp);
      failed(e.message || "the speech worker failed to start");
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
    if (!this.asr || !this.asrReady) return Promise.resolve("");
    const id = this.nextId++;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        this.waiting.delete(id);
        resolve("");
      }, 20_000);
      this.waiting.set(id, (t) => {
        clearTimeout(timer);
        resolve(t);
      });
      this.asr!.postMessage({ type: "transcribe", id, audio }, [audio.buffer]);
    });
  }

  /** Record one question: ends after a second of silence. Null if nothing was said. */
  async listenQuestion(): Promise<string | null> {
    if (!this.asrReady) return webviewListen(); // local recognizer not available (yet): use the webview's
    await this.start();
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

  /** Someone may be talking right now (a recording is open). */
  get recording(): boolean {
    return this.mode === "question" || this.wakeSeg.active || this.convSeg.active;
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

  private convTranscribe(seg: Float32Array): void {
    const on = this.conv;
    if (!on) return;
    this.convBusy = true;
    const secs = (seg.length / RATE).toFixed(1);
    const t0 = performance.now();
    void this.transcribe(seg).then((text) => {
      this.convBusy = false;
      this.onDebug(`conversation: ${secs} s of sound${this.strict ? " (while ARS talked)" : ""} → "${text.trim()}" (${Math.round(performance.now() - t0)} ms)`);
      if (text.trim() && this.conv === on) on(text.trim());
      const next = this.convNext;
      this.convNext = null;
      if (next && this.conv) this.convTranscribe(next);
    });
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
    if (this.conv && this.asrReady) {
      this.convSeg.strictness = this.strict ? 2.2 : 1;
      // While ARS talks its own voice keeps the recording going: cut it every 6 s so what Tommy
      // says over it is heard within seconds, not after 15 s.
      this.convSeg.o.maxMs = this.strict ? 6000 : 15000;
      const seg = this.convSeg.push(f);
      if (seg) {
        if (this.convBusy) {
          this.convNext = seg;
          this.onDebug(`heard ${(seg.length / RATE).toFixed(1)} s more while still transcribing: queued`);
        } else this.convTranscribe(seg);
      }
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

/** Fallback: the webview's own speech recognition (works on some PCs, not all). */
function webviewListen(): Promise<string | null> {
  type Rec = {
    lang: string; interimResults: boolean; continuous: boolean; start(): void;
    onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
    onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null;
  };
  const w = window as unknown as Record<string, unknown>;
  const Ctor = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as (new () => Rec) | undefined;
  if (!Ctor) {
    return Promise.reject(new Error("Speech recognition isn't ready on this PC yet. Right-click the orb to type instead."));
  }
  const rec = new Ctor();
  rec.lang = navigator.language || "en-US";
  rec.interimResults = false;
  rec.continuous = false;
  let text = "";
  return new Promise((resolve, reject) => {
    rec.onresult = (e) => (text = Array.from(e.results).map((r) => r[0].transcript).join(" "));
    rec.onerror = (e) =>
      e.error === "no-speech" || e.error === "aborted"
        ? resolve(null)
        : reject(new Error(`Speech recognition isn't available (${e.error}). Right-click the orb to type instead.`));
    rec.onend = () => resolve(text.trim() || null);
    rec.start();
  });
}
