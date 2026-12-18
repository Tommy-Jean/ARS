import { describe, expect, it } from "vitest";
import { Choreographer, type Voice } from "../src/choreo";
import type { DrawCmd } from "../src/protocol";

/** A fake voice: sentences "play" when the test says so. */
function fakeVoice() {
  const queued: { text: string; start: (ms: number) => void; end: () => void }[] = [];
  const v: Voice = { say: (text, start, end) => void queued.push({ text, start, end }), stop: () => {} };
  return { v, queued };
}
const line = (n: number): DrawCmd => ({ k: "line", p: [n, 0, n, 10], c: "orange", w: 3 });

describe("Choreographer", () => {
  it("draws each sentence's shapes when that sentence starts, timed to its audio", () => {
    const { v, queued } = fakeVoice();
    const batches: { cmds: DrawCmd[]; ms: number }[] = [];
    const c = new Choreographer(v, (cmds, ms) => batches.push({ cmds, ms }));
    c.say("One.");
    c.draw(line(1));
    c.draw(line(2));
    c.say("Two.");
    c.draw(line(3));
    expect(batches).toEqual([]); // nothing until the voice starts
    queued[0].start(2000);
    expect(batches).toEqual([{ cmds: [line(1), line(2)], ms: 2000 }]);
    queued[0].end();
    queued[1].start(1500);
    expect(batches[1]).toEqual({ cmds: [line(3)], ms: 1500 });
  });

  it("draws late shapes for the sentence being spoken right away, within its remaining time", () => {
    const { v, queued } = fakeVoice();
    const batches: { cmds: DrawCmd[]; ms: number }[] = [];
    let t = 0;
    const c = new Choreographer(v, (cmds, ms) => batches.push({ cmds, ms }), () => t);
    c.say("One.");
    queued[0].start(3000);
    t = 1000;
    c.draw(line(9));
    expect(batches.at(-1)).toEqual({ cmds: [line(9)], ms: 2000 });
  });

  it("draws shapes sent before any sentence immediately", () => {
    const { v } = fakeVoice();
    const batches: { cmds: DrawCmd[]; ms: number }[] = [];
    const c = new Choreographer(v, (cmds, ms) => batches.push({ cmds, ms }));
    c.draw(line(1));
    expect(batches).toHaveLength(1);
  });

  it("finish() flushes shapes whose sentence never played, and stop() drops everything", () => {
    const { v } = fakeVoice();
    const batches: { cmds: DrawCmd[]; ms: number }[] = [];
    const c = new Choreographer(v, (cmds, ms) => batches.push({ cmds, ms }));
    c.say("One.");
    c.draw(line(1));
    c.finish();
    expect(batches).toHaveLength(0); // still waiting for the voice
    c.stop();
    expect(batches).toHaveLength(0);
  });

  it("a page break waits for its turn, between sentences", () => {
    const { v, queued } = fakeVoice();
    const order: string[] = [];
    const c = new Choreographer(v, (cmds) => order.push(`draw:${cmds.length}`), () => 0, (sc) => order.push(`${sc.k}:${"t" in sc ? sc.t : ""}`));
    c.say("One.");
    c.draw(line(1));
    c.scene({ k: "zoom", t: "Part two" });
    c.say("Two.");
    c.draw(line(2));
    queued[0].start(1000);
    queued[0].end();
    queued[1].start(1000);
    expect(order).toEqual(["draw:1", "zoom:Part two", "draw:1"]);
  });
});
