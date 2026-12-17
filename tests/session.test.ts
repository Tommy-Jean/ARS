import { describe, expect, it, vi } from "vitest";
import { runAnswer, type StreamFn } from "../src/session";
import type { Cmd } from "../src/protocol";

function fakeStream(chunks: string[], opts: { thinking?: boolean; fail?: Error } = {}): StreamFn {
  return async (_body, _frames, on) => {
    if (opts.thinking) on({ t: "thinking" });
    for (const s of chunks) on({ t: "text", s });
    if (opts.fail) throw opts.fail;
    on({ t: "done" });
  };
}

describe("runAnswer", () => {
  it("turns a chunked stream into commands, in order, as lines complete", async () => {
    const cmds: Cmd[] = [];
    const stream = fakeStream(["TITLE Ga", "s\nSAY Mol", "ecules move.\nDRAW {\"k\":\"circle\",\"p\":[100,100,20]}\nSAY Done."]);
    const res = await runAnswer({ body: {}, frames: true, stream, onCmd: (c) => cmds.push(c) });
    expect(cmds.map((c) => c.k)).toEqual(["title", "say", "circle", "say"]);
    expect(res.spoken).toEqual(["Molecules move.", "Done."]);
    expect(res.raw).toContain("DRAW");
  });

  it("passes the frames flag through and reports thinking", async () => {
    const stream = vi.fn(fakeStream(["SAY ok\n"], { thinking: true }));
    const onThinking = vi.fn();
    await runAnswer({ body: { a: 1 }, frames: false, stream, onCmd: () => {}, onThinking });
    expect(stream.mock.calls[0][0]).toEqual({ a: 1 });
    expect(stream.mock.calls[0][1]).toBe(false);
    expect(onThinking).toHaveBeenCalledTimes(1);
  });

  it("measures time to the first command", async () => {
    let t = 1000;
    const res = await runAnswer({
      body: {}, frames: false, now: () => (t += 250),
      stream: fakeStream(["SAY a\n", "SAY b\n"]), onCmd: () => {},
    });
    expect(res.firstMs).toBe(250);
  });

  it("errors when the model sends nothing usable", async () => {
    await expect(runAnswer({ body: {}, frames: false, stream: fakeStream(["Sorry, I can't."]), onCmd: () => {} }))
      .rejects.toThrow("The model didn't send an explanation.");
  });

  it("keeps what was already drawn when the stream fails part way", async () => {
    const cmds: Cmd[] = [];
    await expect(runAnswer({
      body: {}, frames: false, onCmd: (c) => cmds.push(c),
      stream: fakeStream(["SAY one\nSAY tw"], { fail: new Error("The answer was cut off") }),
    })).rejects.toThrow("cut off");
    expect(cmds).toEqual([{ k: "say", t: "one" }]);
  });
});
