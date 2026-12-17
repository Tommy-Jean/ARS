// "Hey ARS": speech recognition writes the name many ways (ARS, arse, ours, A.R.S., RS…).

const GREETING = String.raw`(?:hey|hay|hi|hello|okay|ok)`;
const NAME = String.raw`(?:a\s*r\s*s|ars|arse|ares|arts|ours|r\s*s)`;
const WAKE = new RegExp(String.raw`^\W*${GREETING}\W+${NAME}\b\W*(.*)$`, "i");

export function matchWake(transcript: string): { wake: boolean; rest: string } {
  const t = transcript.replace(/\./g, " ").replace(/\s+/g, " ").trim();
  const m = WAKE.exec(t);
  if (!m) return { wake: false, rest: "" };
  // The question said in the same breath, minus leading punctuation.
  return { wake: true, rest: m[1].replace(/^[\s,!?:;-]+/, "").trim() };
}
