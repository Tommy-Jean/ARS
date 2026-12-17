// Keeps drawing and speech together: each sentence's shapes are drawn while that
// sentence is spoken, stretched or squeezed to the length of its audio.
import type { DrawCmd } from "./protocol";

export interface Voice {
  /** Queue a sentence; `onStart(ms)` fires when it starts playing, with its length. */
  say(text: string, onStart: (ms: number) => void, onEnd: () => void): void;
  stop(): void;
}

type Seg = { draws: DrawCmd[]; startedAt: number | null; ms: number; pageBefore?: string };

export class Choreographer {
  private segs: Seg[] = [];
  private live: Seg | null = null;
  private pendingPage: string | undefined;
  private stopped = false;

  constructor(
    private voice: Voice,
    private onBatch: (cmds: DrawCmd[], ms: number) => void,
    private now: () => number = () => performance.now(),
    private onPage: (title: string) => void = () => {},
    private onSentence: (text: string) => void = () => {},
    private onIdle: () => void = () => {},
  ) {}

  say(text: string): void {
    if (this.stopped) return;
    const seg: Seg = { draws: [], startedAt: null, ms: 0, pageBefore: this.pendingPage };
    this.pendingPage = undefined;
    this.segs.push(seg);
    this.voice.say(
      text,
      (ms) => {
        if (this.stopped) return;
        if (seg.pageBefore !== undefined) this.onPage(seg.pageBefore);
        seg.startedAt = this.now();
        seg.ms = ms;
        this.live = seg;
        this.onSentence(text);
        if (seg.draws.length) this.onBatch(seg.draws.splice(0), ms);
      },
      () => {
        if (this.live === seg) this.live = null;
        if (!this.stopped && this.segs.at(-1) === seg) this.onIdle();
      },
    );
  }

  draw(cmd: DrawCmd): void {
    if (this.stopped) return;
    const seg = this.segs.at(-1);
    if (!seg) {
      this.onBatch([cmd], 600); // before the first sentence: draw now
      return;
    }
    if (seg.startedAt !== null) {
      const left = Math.max(250, seg.ms - (this.now() - seg.startedAt));
      this.onBatch([cmd], left);
    } else seg.draws.push(cmd);
  }

  /** A new page: it opens just before the next sentence is spoken. */
  page(title: string): void {
    if (this.stopped) return;
    if (!this.segs.length) this.onPage(title);
    else this.pendingPage = title;
  }

  /** The stream ended: shapes waiting for a sentence still play with it. */
  finish(): void {}

  stop(): void {
    this.stopped = true;
    this.segs = [];
    this.live = null;
    this.voice.stop();
  }
}
