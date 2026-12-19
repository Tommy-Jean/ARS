// Voice activity detection: cuts a 16 kHz mic stream into utterances.
// Pure code (tested); the mic plumbing lives in mic.ts.

export const RATE = 16000;
export const FRAME = 320; // 20 ms

export interface SegOpts {
  silenceMs: number; // how long a pause ends an utterance
  maxMs: number; // hard cap per utterance
  minSpeechMs: number; // shorter bursts (clicks, coughs) are dropped
}

const PRE_ROLL = 15; // 300 ms kept from before speech started

export class Segmenter {
  private floor = 0.004; // tracked background level (RMS)
  private pre: Float32Array[] = [];
  private cur: Float32Array[] | null = null;
  private speechFrames = 0;
  private quietFrames = 0;
  private hot = 0;
  /** Above 1 while ARS is talking: speech must be that much louder to count (its own voice may leak in). */
  strictness = 1;

  constructor(public o: SegOpts) {}

  /** An utterance is being recorded right now. */
  get active(): boolean {
    return this.cur !== null;
  }

  /** Feed one 20 ms frame; returns a finished utterance, if this frame ended one. */
  push(frame: Float32Array): Float32Array | null {
    let sum = 0;
    for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
    const rms = Math.sqrt(sum / frame.length);
    const loud = rms > Math.max(0.012 * this.strictness, this.floor * 3.2 * this.strictness);
    // The noise floor follows quiet sound quickly and loud sound very slowly.
    this.floor = loud ? this.floor * 0.9995 + rms * 0.0005 : this.floor * 0.95 + rms * 0.05;

    if (!this.cur) {
      this.pre.push(frame);
      if (this.pre.length > PRE_ROLL) this.pre.shift();
      this.hot = loud ? this.hot + 1 : 0;
      if (this.hot >= 3) {
        this.cur = [...this.pre];
        this.pre = [];
        this.speechFrames = this.hot;
        this.quietFrames = 0;
      }
      return null;
    }

    this.cur.push(frame);
    if (loud) {
      this.speechFrames++;
      this.quietFrames = 0;
    } else this.quietFrames++;

    const frameMs = (FRAME / RATE) * 1000;
    if (this.quietFrames * frameMs >= this.o.silenceMs || this.cur.length * frameMs >= this.o.maxMs) {
      return this.end();
    }
    return null;
  }

  /** End the current utterance now (e.g. the user clicked stop). */
  flush(): Float32Array | null {
    return this.cur ? this.end() : null;
  }

  reset(): void {
    this.cur = null;
    this.pre = [];
    this.hot = 0;
  }

  private end(): Float32Array | null {
    const frames = this.cur!;
    const speechMs = this.speechFrames * (FRAME / RATE) * 1000;
    this.cur = null;
    this.hot = 0;
    this.speechFrames = 0;
    if (speechMs < this.o.minSpeechMs) return null;
    const out = new Float32Array(frames.length * FRAME);
    frames.forEach((f, i) => out.set(f, i * FRAME));
    return out;
  }
}
