import { speak, stopSpeaking } from "./voice";
import type { Lesson, Step } from "./types";

export interface PlayerView {
  showStep(step: Step, index: number, total: number): void;
}

/**
 * Plays a lesson: for each step, shows the visual and speaks the words at the
 * same time. Supports pause, next and previous.
 */
export class Player {
  private lesson: Lesson | null = null;
  private index = 0;
  private token = 0; // bumped on every jump so stale speech callbacks are ignored
  private paused = false;
  voiceOn = true;
  rate = 1;

  constructor(private view: PlayerView) {}

  load(lesson: Lesson): void {
    this.lesson = lesson;
    this.paused = false;
    void this.goto(0);
  }

  get playing(): boolean {
    return !!this.lesson && !this.paused;
  }

  async goto(i: number): Promise<void> {
    if (!this.lesson) return;
    const total = this.lesson.steps.length;
    this.index = Math.max(0, Math.min(total - 1, i));
    const my = ++this.token;
    stopSpeaking();
    const step = this.lesson.steps[this.index];
    this.view.showStep(step, this.index, total);
    if (this.paused) return;
    if (this.voiceOn) await speak(step.say, this.rate);
    else await new Promise((r) => setTimeout(r, Math.max(2500, step.say.length * 60)));
    if (my !== this.token || this.paused) return;
    if (this.index < total - 1) void this.goto(this.index + 1);
  }

  next(): void {
    void this.goto(this.index + 1);
  }
  prev(): void {
    void this.goto(this.index - 1);
  }

  togglePause(): void {
    if (!this.lesson) return;
    this.paused = !this.paused;
    if (this.paused) {
      this.token++;
      stopSpeaking();
    } else {
      void this.goto(this.index);
    }
  }

  stop(): void {
    this.token++;
    this.paused = true;
    stopSpeaking();
  }
}
