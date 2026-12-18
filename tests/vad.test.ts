import { describe, expect, it } from "vitest";
import { Segmenter, FRAME } from "../src/vad";

const silence = (n = 1) => Array.from({ length: n }, () => new Float32Array(FRAME).fill(0.001));
const speech = (n = 1, amp = 0.2) =>
  Array.from({ length: n }, () => Float32Array.from({ length: FRAME }, (_, i) => Math.sin(i / 3) * amp));

function feed(s: Segmenter, frames: Float32Array[]): Float32Array[] {
  const out: Float32Array[] = [];
  for (const f of frames) {
    const seg = s.push(f);
    if (seg) out.push(seg);
  }
  return out;
}

describe("Segmenter (voice activity)", () => {
  it("cuts one segment per utterance, after the silence gap, with pre-roll", () => {
    const s = new Segmenter({ silenceMs: 400, maxMs: 10_000, minSpeechMs: 200 });
    const segs = feed(s, [...silence(25), ...speech(30), ...silence(25)]); // 20ms frames
    expect(segs).toHaveLength(1);
    const ms = (segs[0].length / 16000) * 1000;
    expect(ms).toBeGreaterThanOrEqual(600 + 200); // speech + some pre-roll
    expect(ms).toBeLessThanOrEqual(600 + 300 + 420);
  });

  it("ignores clicks shorter than minSpeechMs", () => {
    const s = new Segmenter({ silenceMs: 300, maxMs: 10_000, minSpeechMs: 250 });
    expect(feed(s, [...silence(20), ...speech(5), ...silence(30)])).toHaveLength(0);
  });

  it("caps long speech at maxMs", () => {
    const s = new Segmenter({ silenceMs: 300, maxMs: 1000, minSpeechMs: 100 });
    const segs = feed(s, [...silence(10), ...speech(120)]);
    expect(segs.length).toBeGreaterThanOrEqual(1);
    expect((segs[0].length / 16000) * 1000).toBeLessThanOrEqual(1000 + 320);
  });

  it("adapts to a noisy room: steady fan noise is not speech", () => {
    const s = new Segmenter({ silenceMs: 300, maxMs: 10_000, minSpeechMs: 200 });
    expect(feed(s, speech(200, 0.01))).toHaveLength(0);
    expect(feed(s, [...speech(30, 0.2), ...speech(30, 0.01)])).toHaveLength(1);
  });

  it("flush returns speech in progress", () => {
    const s = new Segmenter({ silenceMs: 400, maxMs: 10_000, minSpeechMs: 200 });
    feed(s, [...silence(10), ...speech(20)]);
    expect(s.flush()?.length).toBeGreaterThan(0);
    expect(s.flush()).toBeNull();
  });
});
