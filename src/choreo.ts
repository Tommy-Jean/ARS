// Keeps drawing and speech together: each sentence's shapes are drawn while that
// sentence is spoken, stretched or squeezed to the length of its audio.
import { splitMarkers, type DrawCmd, type SceneCmd } from "./protocol";

export interface Voice {
  /** Queue a sentence; `onStart(ms)` fires when it starts playing, with its length. */
  say(text: string, onStart: (ms: number) => void, onEnd: () => void): void;
  stop(): void;
}

type Seg = { draws: DrawCmd[]; startedAt: number | null; ended?: boolean; ms: number; scenesBefore: SceneCmd[] };

export class Choreographer {
  private segs: Seg[] = [];
  private live: Seg | null = null;
  private pendingScenes: SceneCmd[] = [];
  private stopped = false;
  private finished = false;
  private pointTimers: number[] = [];
  /** A SAY marker's moment came: point at the drawing with this id. */
  onPoint: (id: string) => void = () => {};

  constructor(
    private voice: Voice,
    private onBatch: (cmds: DrawCmd[], ms: number) => void,
    private now: () => number = () => performance.now(),
    private onScene: (cmd: SceneCmd) => void = () => {},
    private onSentence: (text: string) => void = () => {},
    private onIdle: () => void = () => {},
  ) {}

  say(said: string): void {
    if (this.stopped) return;
    const { text, marks } = splitMarkers(said);
    if (!text) return;
    const seg: Seg = { draws: [], startedAt: null, ms: 0, scenesBefore: this.pendingScenes };
    this.pendingScenes = [];
    this.segs.push(seg);
    this.voice.say(
      text,
      (ms) => {
        if (this.stopped) return;
        for (const sc of seg.scenesBefore) this.onScene(sc);
        seg.startedAt = this.now();
        seg.ms = ms;
        // "{fan}" in the sentence: circle the fan as the voice gets there.
        for (const m of marks) {
          const t = setTimeout(() => { if (!this.stopped) this.onPoint(m.id); }, Math.max(0, m.at * ms * 0.92));
          this.pointTimers.push(t as unknown as number);
        }
        this.live = seg;
        this.onSentence(text);
        if (seg.draws.length) this.onBatch(seg.draws.splice(0), ms);
      },
      () => {
        if (this.live === seg) this.live = null;
        seg.ended = true;
        if (!this.stopped && this.segs.at(-1) === seg) {
          if (this.finished) this.flushScenes();
          this.onIdle();
        }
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

  /** A new page, a zoom into a sub-concept box, or back: it happens just before the next sentence is spoken. */
  scene(cmd: SceneCmd): void {
    if (this.stopped) return;
    if (!this.segs.length) this.onScene(cmd);
    else this.pendingScenes.push(cmd);
  }

  /** The stream ended: shapes waiting for a sentence still play with it. */
  private flushScenes(): void {
    for (const sc of this.pendingScenes.splice(0)) this.onScene(sc);
  }

  finish(): void {
    this.finished = true;
    // A final navigation command may have no speech after it (e.g. "go back").
    if (this.segs.length === 0 || this.segs.at(-1)?.ended) this.flushScenes();
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.pointTimers) clearTimeout(t);
    this.pointTimers = [];
    this.segs = [];
    this.live = null;
    this.voice.stop();
  }
}
