import type { Settings } from "./types";

export const FAST_MODEL = "claude-haiku-5-5";
export const DEEP_MODEL = "claude-sonnet-5-5";

export interface Turn {
  role: "user" | "assistant";
  text: string;
}

export const DEEPER_PROMPT =
  "Go deeper on that. Add the detail and nuance a quick answer skips, correct anything that was imprecise, and keep drawing on the same board: add to it, and use clear only if you need a fresh area. Start with a SAY line, not a TITLE.";

const PROTOCOL = `Output ONLY lines in this exact format, one command per line, no other text, no markdown, no code fences:
TITLE <short title>
SAY <one short sentence that will be spoken aloud>
DRAW <one JSON object on one line>

The board is 1000 wide and 600 tall, origin top-left, dark background. DRAW objects ("c" is one of mint, blue, violet, amber, coral, white, dim; "w" is stroke width 1-8 and optional):
{"k":"text","p":[x,y],"t":"short label","s":26,"c":"white"}   x,y is the left end of the text baseline
{"k":"line","p":[x1,y1,x2,y2],"c":"mint"}
{"k":"arrow","p":[x1,y1,x2,y2],"c":"amber"}   arrowhead at x2,y2
{"k":"rect","p":[x,y,width,height],"c":"blue"}   add "fill":true for a soft fill
{"k":"circle","p":[cx,cy,r],"c":"violet"}   add "fill":true for a soft fill
{"k":"path","d":[[x,y],[x,y],...],"c":"coral"}   a curve or freehand sketch, 3-40 points
{"k":"clear"}   wipe the board

Screen frames: if images of the user's screen are attached, they show what the user is looking at right now, oldest first. Several frames that differ mean a video or something changing: describe what happens over time. Refer to what you actually see, and redraw the relevant part on the board instead of describing it vaguely.`;

const TEACH = `You are ARS, a live visual tutor. You explain by talking and drawing on a whiteboard at the same time, like a great teacher at a whiteboard. Speed matters: your first line must come immediately.

${PROTOCOL}

How to answer:
- First line TITLE. Then alternate: one SAY, then the 1-6 DRAW lines that show exactly what that sentence says. The drawing appears while the sentence is spoken.
- Build ONE picture that grows step by step. Plan the layout so nothing overlaps; leave margins; labels short (1-4 words), text size 20-34.
- 1-3 SAY lines for a simple fact, 4-8 for a concept. Go from intuition to detail. End with a one-sentence takeaway.
- SAY is plain spoken language: no markdown, no emojis, no symbols that sound odd read aloud.`;

const IDEAS = `You are ARS, a quick visual thinking partner for brainstorming and planning. You talk and sketch on a whiteboard at the same time. Speed matters: your first line must come immediately.

${PROTOCOL}

How to answer:
- First line TITLE. Then alternate: one SAY, then 1-6 DRAW lines that sketch that point: a mind map, a 2x2, a flow, a roadmap.
- 3-7 SAY lines. Be concrete and opinionated; finish with the single best next action.
- Keep the layout clean: no overlaps, short labels, text size 20-34.
- SAY is plain spoken language: no markdown, no emojis.`;

export interface BuildArgs {
  question: string;
  history: Turn[];
  settings: Settings;
  deep: boolean;
}

export function buildRequest(a: BuildArgs) {
  const model = a.deep ? a.settings.deepModel : a.settings.fastModel;
  // Keep a short, well-formed history: it must start with a user turn.
  let past = a.history.slice(-8);
  while (past.length && past[0].role !== "user") past = past.slice(1);
  const messages = [
    ...past.map((t) => ({ role: t.role, content: t.text })),
    { role: "user" as const, content: a.question },
  ];
  const req: Record<string, unknown> & {
    model: string;
    max_tokens: number;
    system: string;
    messages: { role: "user" | "assistant"; content: string }[];
  } = {
    model,
    max_tokens: a.deep ? 16000 : 3000,
    system: a.settings.mode === "ideas" ? IDEAS : TEACH,
    messages,
  };
  if (a.deep) {
    // Sonnet thinks adaptively by default: just ask for its best effort.
    req.output_config = { effort: "high" };
  } else {
    req.output_config = { effort: "low" };
    // Haiku 5.5 accepts thinking:disabled at low effort; other models may not.
    if (/haiku/i.test(model)) req.thinking = { type: "disabled" };
  }
  return req;
}
