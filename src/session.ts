import { LineSplitter, parseLine, type Cmd } from "./protocol";

export type StreamEvent = { t: "text"; s: string } | { t: "thinking" } | { t: "done" };
export type StreamFn = (
  body: unknown,
  frames: boolean,
  on: (e: StreamEvent) => void,
  signal?: AbortSignal,
) => Promise<void>;

export interface AnswerArgs {
  body: unknown;
  frames: boolean;
  stream: StreamFn;
  onCmd: (c: Cmd) => void;
  onThinking?: () => void;
  signal?: AbortSignal;
  now?: () => number;
}

export interface Answer {
  raw: string;
  spoken: string[];
  firstMs: number | null;
}

/** Stream one answer, turning text into commands the moment each line is complete. */
export async function runAnswer(a: AnswerArgs): Promise<Answer> {
  const now = a.now ?? (() => performance.now());
  const t0 = now();
  const split = new LineSplitter();
  const res: Answer = { raw: "", spoken: [], firstMs: null };
  let got = 0;
  const handle = (lines: string[]) => {
    for (const line of lines) {
      const cmd = parseLine(line);
      if (!cmd) continue;
      if (res.firstMs === null) res.firstMs = Math.round(now() - t0);
      got++;
      res.raw += line + "\n";
      if (cmd.k === "say") res.spoken.push(cmd.t);
      a.onCmd(cmd);
    }
  };
  await a.stream(
    a.body,
    a.frames,
    (e) => {
      if (e.t === "text") handle(split.push(e.s));
      else if (e.t === "thinking") a.onThinking?.();
    },
    a.signal,
  );
  handle(split.flush());
  if (!got) throw new Error("The model didn't send an explanation. Try asking again.");
  return res;
}
