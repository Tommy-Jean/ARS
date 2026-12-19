import { describe, expect, it, vi } from "vitest";
import { parseLine, splitMarkers } from "../src/protocol";
import { Choreographer, type Voice } from "../src/choreo";
import { describeDraw } from "../src/describe";

describe("named drawings and speech markers", () => {
  it("keeps a valid id on a drawing, drops a bad one", () => {
    expect(parseLine('DRAW {"k":"text","p":[10,20],"t":"hi","id":"Fan"}')).toMatchObject({ k: "text", id: "fan" });
    expect(parseLine('DRAW {"k":"text","p":[10,20],"t":"hi","id":"<script>"}')).not.toHaveProperty("id");
    expect(parseLine('DRAW {"k":"erase","id":"fan"}')).toEqual({ k: "erase", id: "fan" });
    expect(parseLine('DRAW {"k":"erase"}')).toBeNull();
  });
  it("strips markers from speech and says where they sit", () => {
    const r = splitMarkers("{fan}The fan pulls air in, and {turbine}the turbine spins it.");
    expect(r.text).toBe("The fan pulls air in, and the turbine spins it.");
    expect(r.marks.map((m) => m.id)).toEqual(["fan", "turbine"]);
    expect(r.marks[0].at).toBeLessThan(r.marks[1].at);
  });
  it("points at each marker while its sentence plays", () => {
    vi.useFakeTimers();
    let started: ((ms: number) => void) | null = null;
    const spoken: string[] = [];
    const voice: Voice = { say: (t, onStart) => { spoken.push(t); started = onStart; }, stop: () => {} };
    const c = new Choreographer(voice, () => {});
    const pts: string[] = [];
    c.onPoint = (id) => pts.push(id);
    c.say("Look at {slope}the slope here.");
    expect(spoken).toEqual(["Look at the slope here."]);
    started!(2000);
    vi.advanceTimersByTime(2000);
    expect(pts).toEqual(["slope"]);
    vi.useRealTimers();
  });
  it("names show in what ARS remembers about its windows", () => {
    expect(describeDraw({ k: "text", p: [0, 0], t: "slope", c: "white", s: 20, id: "slope" })).toBe('text "slope" #slope');
  });
});

describe("pausing", () => {
  it("holds the pointing while paused and carries on after", () => {
    vi.useFakeTimers();
    let now = 0;
    let started: ((ms: number) => void) | null = null;
    const voice: Voice = { say: (_t, onStart) => { started = onStart; }, stop: () => {} };
    const c = new Choreographer(voice, () => {}, () => now);
    const pts: string[] = [];
    c.onPoint = (id) => pts.push(id);
    c.say("Now look {end}here.");
    started!(1000);
    vi.advanceTimersByTime(300); now = 300;
    c.pause();
    vi.advanceTimersByTime(5000); now = 5300;
    expect(pts).toEqual([]);
    c.resume();
    vi.advanceTimersByTime(1000);
    expect(pts).toEqual(["end"]);
    vi.useRealTimers();
  });
});
