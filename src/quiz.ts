// Quiz cards (Tommy, 2026-12-19: "when I asked him to quiz me there was no box with question 1
// and choices I can click; he didn't tell me if I got it right"). The model sends
//   QUIZ {"q":"Which curve grows faster?","choices":["The straight line","The steep curve"],"answer":1}
// and the current window shows a card: "Question 1", the choices A-D to click (or say). ARS marks
// the pick right (green) or wrong (red) at once, keeps the score, then explains and asks the next.
// Pure code here (tested); the card lives in board.ts, the flow in main.ts.
import { normalize } from "./intents";

export interface QuizCmd {
  k: "quiz";
  q: string;
  choices: string[];
  answer: number;
}

const clean = (s: unknown, max: number) => (typeof s === "string" ? s.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");

/** QUIZ <json> → a checked quiz card, or null. */
export function parseQuiz(json: string): QuizCmd | null {
  let o: Record<string, unknown>;
  try { o = JSON.parse(json); } catch { return null; }
  if (!o || typeof o !== "object") return null;
  const q = clean(o.q ?? o.question, 220);
  const raw = Array.isArray(o.choices) ? o.choices : Array.isArray(o.options) ? o.options : [];
  const choices = raw.map((c) => clean(c, 90)).filter(Boolean).slice(0, 4);
  let answer = typeof o.answer === "number" ? Math.round(o.answer) : typeof o.answer === "string" ? "ABCD".indexOf(o.answer.trim().toUpperCase().slice(0, 1)) : -1;
  if (answer < 0 && typeof o.answer === "string") answer = choices.findIndex((c) => c.toLowerCase() === String(o.answer).trim().toLowerCase());
  if (!q || choices.length < 2 || answer < 0 || answer >= choices.length) return null;
  return { k: "quiz", q, choices, answer };
}

export const LETTERS = ["A", "B", "C", "D"];
const ORDINAL: Record<string, number> = { first: 0, "1": 0, second: 1, "2": 1, third: 2, "3": 2, fourth: 3, "4": 3, last: -1, one: 0 };
const FILLER = new Set("the a an is it its i think say pick choose answer option choice my that one this guess maybe probably go with".split(" "));

/**
 * Which choice did Tommy say? "B", "answer b", "the second one", "the steep curve" (the words of a
 * choice). -1 when it's not clearly an answer (then it's treated as a normal question).
 */
export function matchChoice(said: string, choices: string[]): number {
  const t = normalize(said);
  if (!t) return -1;
  const words = t.split(" ");
  // A letter on its own, or "answer/option/choice/letter B".
  const letter = /^(?:(?:it'?s |i think |answer |option |choice |letter |i pick |i say )?([abcd])|(?:answer|option|choice|letter) ([abcd]))$/.exec(t);
  if (letter) { const i = "abcd".indexOf(letter[1] ?? letter[2]); return i < choices.length ? i : -1; }
  // "the second one", "the last one", "number 2"
  if (words.length <= 4) {
    const w = words.find((x) => x in ORDINAL && x !== "one");
    if (w) { const i = ORDINAL[w] === -1 ? choices.length - 1 : ORDINAL[w]; if (i < choices.length) return i; }
  }
  // The words of a choice ("the steep one"): what was said must belong to one choice, not the others.
  const content = (x: string) => normalize(x).split(" ").filter((w) => w.length > 1 && !FILLER.has(w)).map((w) => w.replace(/s$/, ""));
  const said_ = content(t);
  if (!said_.length || words.length > 10) return -1;
  const scores = choices.map((c) => { const cw = new Set(content(c)); return said_.filter((w) => cw.has(w)).length / said_.length; });
  const best = Math.max(...scores);
  const i = scores.indexOf(best);
  const second = Math.max(...scores.filter((_, j) => j !== i), 0);
  return best >= 0.6 && best > second ? i : -1;
}

/** What ARS asks the model after a pick: right or wrong is already decided here, not by the model. */
export function answerPrompt(n: number, quiz: QuizCmd, pick: number, score: { right: number; total: number }): string {
  const right = pick === quiz.answer;
  return `[Quiz, question ${n}: "${quiz.q}". I answered ${LETTERS[pick]}) ${quiz.choices[pick]}. That is ${right ? "RIGHT" : `WRONG; the right answer is ${LETTERS[quiz.answer]}) ${quiz.choices[quiz.answer]}`}. Score ${score.right}/${score.total}.] KEEP. In one short SAY tell me I'm ${right ? "right" : "wrong"}, then explain why in 1-2 SAY lines pointing at the drawing (draw a small note if it helps), then ask the next question as a QUIZ line. After 5 questions, stop and give my score instead.`;
}
