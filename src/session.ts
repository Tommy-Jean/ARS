import { isAction, isScene, LineSplitter, parseLine, splitMarkers, type Cmd, type DrawCmd } from "./protocol";

export type Usage = { input?: number | null; output?: number | null; cacheRead?: number | null; cacheWrite?: number | null };
export type StreamEvent = { t: "text"; s: string } | { t: "thinking" } | { t: "usage"; u: Usage } | { t: "done" };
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
  /** Every line the model sent, accepted or not, with ms since the request (for the test log). */
  onLine?: (line: string, accepted: boolean, ms: number) => void;
  onThinking?: () => void;
  signal?: AbortSignal;
  now?: () => number;
}

export type VisualAudit = {
  firstDrawMs: number | null;
  firstRichMs: number | null;
  totalMs: number;
  kinds: Partial<Record<DrawCmd["k"], number>>;
  rejectedDraws: number;
  rejectedLines: number;
  sceneParts: number;
  droppedSceneParts: number;
};
const RICH = new Set<DrawCmd["k"]>(["scene3d","sim","svg","graph","plot","bars","math"]);
function isDraw(c: Cmd): c is DrawCmd {
  return !isScene(c) && !isAction(c) && !["title","keep","say","note"].includes(c.k);
}

export interface Answer {
  raw: string;
  spoken: string[];
  /** First text from the API (any), first complete command, first SAY, first 3D model drawing. */
  firstTokenMs: number | null;
  firstMs: number | null;
  firstSayMs: number | null;
  modelMs: number | null;
  visual: VisualAudit;
  /** Token counts the API reported (largest value seen for each). */
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
  /** Characters of the answer that built 3D models (MODEL and the DRAW lines after it), for the cost split. */
  modelChars: number;
}

/** Stream one answer, turning text into commands the moment each line is complete. */
export async function runAnswer(a: AnswerArgs): Promise<Answer> {
  const now = a.now ?? (() => performance.now());
  const t0 = now();
  const split = new LineSplitter();
  const res: Answer = { raw: "", spoken: [], firstTokenMs: null, firstMs: null, firstSayMs: null, modelMs: null, visual: { firstDrawMs:null, firstRichMs:null, totalMs:0, kinds:{}, rejectedDraws:0, rejectedLines:0, sceneParts:0, droppedSceneParts:0 }, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, modelChars: 0 };
  let got = 0;
  let inModel = false;
  const handle = (lines: string[]) => {
    for (const line of lines) {
      let cmd = parseLine(line);
      // Plain sentences without a command (the model slipped out of the format): speak them
      // instead of failing the whole answer ("The model didn't send an explanation").
      if (!cmd && /^\s*[\p{L}"'(]/u.test(line) && !/^\s*[A-Z]{3,}\b/.test(line) && line.trim().length > 2) {
        cmd = parseLine("SAY " + line.trim());
        a.onLine?.(line, false, Math.round(now() - t0));
        a.onLine?.("(plain text, spoken as a SAY)", true, Math.round(now() - t0));
      } else a.onLine?.(line, !!cmd, Math.round(now() - t0));
      if (!cmd) {
        res.visual.rejectedLines++;
        if (/^\s*DRAW\b/i.test(line)) res.visual.rejectedDraws++;
        continue;
      }
      if (res.firstMs === null) res.firstMs = Math.round(now() - t0);
      got++;
      res.raw += line + "\n";
      if (cmd.k === "model") inModel = true;
      else if (!isDraw(cmd)) inModel = false;
      if (inModel && isDraw(cmd) && res.modelMs === null) res.modelMs = Math.round(now() - t0);
      if (cmd.k === "model" || (inModel && isDraw(cmd))) res.modelChars += line.length + 1;
      if (cmd.k === "say") {
        if (res.firstSayMs === null) res.firstSayMs = Math.round(now() - t0);
        res.spoken.push(splitMarkers(cmd.t).text);
      }
      if (isDraw(cmd) && cmd.k !== "clear") {
        const audit=res.visual; audit.kinds[cmd.k]=(audit.kinds[cmd.k]??0)+1;
        if (audit.firstDrawMs===null) audit.firstDrawMs=Math.round(now()-t0);
        if (RICH.has(cmd.k) && audit.firstRichMs===null) audit.firstRichMs=Math.round(now()-t0);
        if (cmd.k==="scene3d") {
          audit.sceneParts+=cmd.objects.length;
          // Count removed parts without retaining rejected content or logging it.
          try {
            const raw=JSON.parse(line.replace(/^\s*DRAW\b\s*:?\s*/i,""));
            if(Array.isArray(raw.objects)) audit.droppedSceneParts+=Math.max(0,raw.objects.length-cmd.objects.length);
          } catch { /* already validated; metrics must never interrupt the lesson */ }
        }
      }
      a.onCmd(cmd);
    }
  };
  await a.stream(
    a.body,
    a.frames,
    (e) => {
      if (e.t === "text") {
        if (res.firstTokenMs === null) res.firstTokenMs = Math.round(now() - t0);
        handle(split.push(e.s));
      }
      else if (e.t === "thinking") a.onThinking?.();
      else if (e.t === "usage") {
        const u = res.usage;
        u.input = Math.max(u.input, e.u.input ?? 0);
        u.output = Math.max(u.output, e.u.output ?? 0);
        u.cacheRead = Math.max(u.cacheRead, e.u.cacheRead ?? 0);
        u.cacheWrite = Math.max(u.cacheWrite, e.u.cacheWrite ?? 0);
      }
    },
    a.signal,
  );
  handle(split.flush());
  res.visual.totalMs = Math.round(now() - t0);
  if (!got) throw new Error("The model didn't send an explanation. Try asking again.");
  return res;
}

/** These are command-receipt timings, not GPU render or speech completion times. */
export function answerDiagnostics(answer: Answer, model: string, effort: string, firstPlaybackMs: number | null = null, playbackKind?: "audio" | "captions"): string {
  const a=answer.visual;
  const sec=(n:number|null)=>n===null?"not received":(n/1000).toFixed(1)+"s";
  const counts=Object.entries(a.kinds).map(([k,v])=>k+" ×"+v).join(", ")||"none";
  return [
    "Model: "+model+" · "+effort+" effort",
    "First line: "+sec(answer.firstMs)+"  |  First SAY: "+sec(answer.firstSayMs),
    "First voice/caption playback: "+(firstPlaybackMs === null ? "not started at stream completion" : sec(firstPlaybackMs) + (playbackKind ? " ("+playbackKind+")" : ""))+"  |  First DRAW: "+sec(a.firstDrawMs),
    "First rich visual: "+sec(a.firstRichMs)+"  |  Full response: "+sec(a.totalMs),
    "Accepted draw commands: "+counts,
    "3D object definitions: "+a.sceneParts+"  |  Dropped 3D definitions: "+a.droppedSceneParts,
    "Rejected DRAW lines: "+a.rejectedDraws+"  |  All rejected lines: "+a.rejectedLines,
    "Command times measure receipt; playback measures the first actual presentation, not completion."
  ].join("\n");
}
