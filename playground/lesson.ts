import { isScene, parseLine, type Cmd, type DrawCmd, type SceneCmd } from "../src/protocol";

export type Control = Extract<Cmd, { k: "title" | "keep" }> | SceneCmd;
export interface LessonStep { controls: Control[]; caption: string; draws: string[]; line: number }
export interface Lesson { steps: LessonStep[]; valid: number; rejected: { line: number; text: string }[]; notes: number; warnings: string[] }

export function isDraw(cmd: Cmd): cmd is DrawCmd {
  return !isScene(cmd) && !["title", "keep", "say", "note"].includes(cmd.k);
}

// Match Choreographer: a scene command after a SAY takes effect before the *next* SAY.
// A complete recorded transcript is grouped into sentence batches, not streamed live.
export function parseLesson(source: string): Lesson {
  const lesson: Lesson = { steps: [], valid: 0, rejected: [], notes: 0, warnings: [] };
  let pending: Control[] = [];
  let step: LessonStep | undefined;
  const flush = () => { if (step) lesson.steps.push(step); step = undefined; };
  source.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1;
    if (!raw.trim()) return;
    const cmd = parseLine(raw);
    if (!cmd) { lesson.rejected.push({ line, text: raw.slice(0, 160) }); return; }
    lesson.valid++;
    if (cmd.k === "note") { lesson.notes++; return; }
    if (cmd.k === "title" || cmd.k === "keep") {
      flush(); pending.push(cmd); return;
    }
    if (isScene(cmd)) { pending.push(cmd); return; }
    if (cmd.k === "say") {
      flush(); step = { controls: pending, caption: cmd.t, draws: [], line }; pending = []; return;
    }
    if (isDraw(cmd)) {
      if (!step) { step = { controls: pending, caption: "", draws: [], line }; pending = []; }
      step.draws.push(raw);
    }
  });
  flush();
  if (pending.length) {
    // A trailing TITLE/KEEP can be applied to an empty board; a trailing scene after a
    // sentence would remain queued in ARS, so don't falsely show it as having executed.
    if (pending.some(c => c.k === "title" || c.k === "keep") || lesson.steps.length === 0)
      lesson.steps.push({ controls: pending, caption: "", draws: [], line: source.split(/\r?\n/).length });
    else lesson.warnings.push("Trailing PAGE, ZOOM or BACK has no following SAY; ARS would leave it queued.");
  }
  if (lesson.notes) lesson.warnings.push(`${lesson.notes} NOTE command(s) ignored; the playground never changes ARS memory.`);
  return lesson;
}

export function sentenceMs(text: string): number {
  return Math.max(1100, Math.min(10000, text.trim().split(/\s+/).length * 340 + 450));
}
