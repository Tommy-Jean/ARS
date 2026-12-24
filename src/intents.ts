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

/**
 * "Can you put more detail", "go deeper", "correct the 3D model": he wants the thought-through version, so
 * the stronger model answers. This replaced the Go deeper button (Tommy, 2026-12-23: its answer was what
 * he had hoped to get by asking for more detail).
 */
const DEPTH = /\b((go|going|dig|think|look) (a (bit|little) )?(deeper|harder)|(more|extra|greater|better) (in[- ]?depth )?(3d )?(detail(s|ed)?|depth|realistic|accurate|precise)|in[- ]?depth|in (more |greater |full )?detail|(?<!\b(?:i|to|we) )(correct|fix|improve|redo|rebuild) (it|that|this|the (3d )?(model|drawing|diagram))|(that|it|this|the (3d )?(model|drawing|diagram))('s| is| looks) (all )?(wrong|not right|incorrect|inaccurate|not accurate))\b/;
const NOT_DEPTH = /\b(less|no|without|skip the|not so much) (more |extra )?(detail|depth)/;
export function wantsDepth(raw: string): boolean {
  const t = raw.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, " ");
  return DEPTH.test(t) && !NOT_DEPTH.test(t);
}

const STOPWORDS = new Set("the a an and or of to in on at is it its this that what why how so is are was be you your i me my we do does can for with as by from".split(" "));

/**
 * Is this just ARS's own voice coming back through the microphone? Its own voice comes back
 * in the same order, so pairs of neighbouring words match what it said. A real question about
 * the same topic reuses its words but rarely its word pairs (a single-word check dropped
 * Tommy's follow-ups: "what's the difference between a derivative and an integral" looked
 * like an echo of an answer about derivatives).
 */
export function isEcho(heard: string, recentlySpoken: string[]): boolean {
  const words = normalize(heard).split(" ").filter((w) => w.length > 1);
  if (words.length < 2) return false;
  const spoken = recentlySpoken.map((s) => normalize(s).split(" ").filter((w) => w.length > 1));
  const pairs = new Set(spoken.flatMap((ws) => ws.slice(1).map((w, i) => `${ws[i]} ${w}`)));
  const said = new Set(spoken.flat());
  let pairHits = 0;
  for (let i = 1; i < words.length; i++) if (pairs.has(`${words[i - 1]} ${words[i]}`)) pairHits++;
  const content = words.filter((w) => !STOPWORDS.has(w));
  const contentHits = content.filter((w) => said.has(w)).length;
  // The recognizer garbles some of ARS's words ("a mutex" -> "a new text") even in an echo.
  return pairHits / (words.length - 1) >= 0.4 || (content.length >= 2 && contentHits / content.length >= 0.8);
}
/**
 * ARS's voice and Tommy's words can land in one recording (he talks over it, or right after it).
 * Keep what he said: the words at the end that aren't ARS's own. Null when nothing of his is left.
 */
export function stripEcho(heard: string, recentlySpoken: string[]): string | null {
  const raw = heard.trim().split(/\s+/);
  const said = new Set(recentlySpoken.flatMap((s) => normalize(s).split(" ")));
  const n = (w: string) => normalize(w);
  const neutral = (w: string) => n(w).length <= 1 || STOPWORDS.has(n(w));
  // Walk back from the end until three of ARS's (non-filler) words in a row: that's where its voice was.
  let start = raw.length, run = 0;
  for (let i = raw.length - 1; i >= 0; i--) {
    if (neutral(raw[i])) { if (!run) start = i; continue; }
    if (said.has(n(raw[i]))) { run++; if (run >= 3) break; }
    else { run = 0; start = i; }
  }
  const tail = raw.slice(start).join(" ");
  const words = normalize(tail).split(" ").filter(Boolean);
  if (words.length < 3 || isEcho(tail, recentlySpoken)) return null;
  return tail;
}
