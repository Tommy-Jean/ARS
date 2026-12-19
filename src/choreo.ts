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
  private pointTimers: { t: number; at: number; id: string }[] = [];
  private pausedPoints: { left: number; id: string }[] | null = null;
  /** A SAY marker's moment came: point at the drawing with this id. */
  onPoint: (id: string) => void = () => {};
  /** No {markers} in a sentence: find what it mentions among the drawings (autopoint.ts). */
  autoPoint: ((text: string, upcoming: DrawCmd[]) => { id: string; at: number }[]) | null = null;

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
        for (const m of marks) this.schedulePoint(m.id, Math.max(0, m.at * ms * 0.92));
        if (!marks.length && this.autoPoint) for (const m of this.autoPoint(text, seg.draws)) this.schedulePoint(m.id, Math.max(0, m.at * ms * 0.92));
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

  private schedulePoint(id: string, delay: number): void {
    const at = this.now() + delay;
    const t = setTimeout(() => {
      this.pointTimers = this.pointTimers.filter((p) => p.t !== (t as unknown as number));
      if (!this.stopped) this.onPoint(id);
    }, delay) as unknown as number;
    this.pointTimers.push({ t, at, id });
  }

  /** "Wait": hold the pointing too (the voice is paused by the speaker). */
  pause(): void {
    if (this.pausedPoints) return;
    const now = this.now();
    this.pausedPoints = this.pointTimers.map((p) => ({ left: Math.max(0, p.at - now), id: p.id }));
    for (const p of this.pointTimers) clearTimeout(p.t);
    this.pointTimers = [];
  }

  /** "Go": the pointing carries on where it was. */
  resume(): void {
    const held = this.pausedPoints;
    this.pausedPoints = null;
    for (const p of held ?? []) this.schedulePoint(p.id, p.left);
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

  /** Draw right away, whatever sentence is playing (drawings that arrive after the speech). */
  drawNow(cmd: DrawCmd, ms = 1800): void {
    if (this.stopped) return;
    this.onBatch([cmd], ms);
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
    for (const p of this.pointTimers) clearTimeout(p.t);
    this.pointTimers = [];
    this.pausedPoints = null;
    this.segs = [];
    this.live = null;
    this.voice.stop();
  }
}
