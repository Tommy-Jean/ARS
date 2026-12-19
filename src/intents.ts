// What Tommy means when he talks while ARS is talking (conversation mode). Pure code, tested.
//   "wait", "hold on", "one sec"      -> pause (ARS freezes, keeps its place)
//   "go", "go on", "keep going"       -> resume
//   "stop", "never mind"              -> stop
//   "say that again", "repeat that"   -> replay the last part (no new API call)
//   "clear it", "close the boards"    -> clear the windows (they shrink back into the orb)
//   anything else with a few words    -> a new question (interrupts ARS)
export type Intent = "pause" | "resume" | "stop" | "replay" | "clear" | "ask" | "noise";

/** Lowercase, no punctuation, without a leading "hey ARS" / "ARS,". */
export function normalize(t: string): string {
  return t.toLowerCase().replace(/[^\p{L}\p{N}'\s]/gu, " ").replace(/\s+/g, " ").trim()
    .replace(/^(hey |hi |okay |ok )?(ars|ours|ares|arse|arts)\b ?/, "").trim();
}

const PAUSE = /^(wait|wait up|hold on|hold up|hang on|one sec(ond)?|just a sec(ond)?|a sec(ond)?|pause|give me a (sec|second|moment|minute)|(stop|wait) (for )?a (sec|second|moment|minute)|one moment|just a moment|un instant|attends?)\b/;
const RESUME = /^((ok(ay)?|alright|all right|yeah|yes|right|cool) )?(go|go on|go ahead|continue|keep going|carry on|resume|unpause|you can (go|continue|keep going)|proceed|vas y|continue)( (on|now|please|ars))?$/;
const STOP = /^(stop|stop it|stop talking|shut up|be quiet|quiet|never ?mind|cancel|forget it|that's enough|enough|ok stop|okay stop)$/;
const REPLAY = /\b(say (that|it|this) again|repeat (that|it|this|the last (bit|part|sentence))|what did you (just )?say|come again|one more time|say again|replay (that|it))\b/;
const CLEAR = /^(clear (it|that|this|the board|the boards|the windows|everything|the screen|all)|close (it|them|the windows|the boards|everything)|get rid of (it|them|the windows))\b/;

export function intentOf(raw: string): Intent {
  const t = normalize(raw);
  if (!t) return "noise";
  const pause = PAUSE.exec(t);
  // "Wait, what's a derivative?" is a question, not a pause.
  if (pause) return t.slice(pause[0].length).trim().split(" ").filter(Boolean).length >= 3 ? "ask" : "pause";
  if (RESUME.test(t)) return "resume";
  if (STOP.test(t)) return "stop";
  if (REPLAY.test(t)) return "replay";
  if (CLEAR.test(t)) return "clear";
  // Filler and one-word noises ("uh", "yeah", "hmm") never interrupt.
  const words = t.split(" ").filter(Boolean);
  if (words.length < 2 && !/\?$/.test(raw.trim())) return "noise";
  return "ask";
}

/** Is this just ARS's own voice coming back through the microphone? */
export function isEcho(heard: string, recentlySpoken: string[]): boolean {
  const words = normalize(heard).split(" ").filter((w) => w.length > 1);
  if (words.length < 2) return false;
  const said = new Set(recentlySpoken.flatMap((s) => normalize(s).split(" ")));
  const hits = words.filter((w) => said.has(w)).length;
  // 50%: the recognizer garbles some of ARS's words ("a mutex" -> "a new text") even when it's an echo.
  return hits / words.length >= 0.5;
}
