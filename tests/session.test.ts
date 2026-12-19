import { describe, expect, it, vi } from "vitest";
import { answerDiagnostics, runAnswer, type StreamFn } from "../src/session";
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
    expect(res.firstTokenMs).toBe(250);
    expect(res.firstMs).toBe(500);
  });

  it("times the 3D model: the first drawing after MODEL", async () => {
    let t = 0;
    const res = await runAnswer({
      body: {}, frames: false, now: () => (t += 100), onCmd: () => {},
      stream: fakeStream([
        'TITLE Jet\nSAY Air goes in.\nDRAW {"k":"text","p":[80,100],"t":"Air"}\n',
        'MODEL Jet engine\nDRAW {"k":"scene3d","area":[20,20,960,560],"objects":[{"type":"part","name":"fan","n":18}]}\nSAY Look at the fan.\n',
      ]),
    });
    expect(res.firstSayMs).toBe(300);
    expect(res.modelMs).toBe(500);
  });

  it("distinguishes arrival of a visual from the first line and counts rejected DRAWs and scene parts", async () => {
    let time=0;
    const res=await runAnswer({
      body:{},frames:false,now:()=>time+=100,onCmd:()=>{},
      stream:fakeStream([
        'TITLE Blimp\nSAY Air provides lift.\n',
        'DRAW {"k":"scene3d","area":[30,30,900,500],"objects":[{"type":"ellipsoid","size":[8,3,3]},{"type":"not-supported"}]}\n',
        'DRAW {invalid}\nDRAW {"k":"text","p":[80,100],"t":"Lift"}\n'
      ])
    });
    expect(res.firstTokenMs).toBe(100);
    expect(res.firstMs).toBe(200);
    expect(res.firstSayMs).toBe(300);
    expect(res.visual.firstDrawMs).toBe(400);
    expect(res.visual.firstRichMs).toBe(500);
    expect(res.visual.kinds).toEqual({scene3d:1,text:1});
    expect(res.visual.sceneParts).toBe(1);
    expect(res.visual.droppedSceneParts).toBe(1);
    expect(res.visual.rejectedDraws).toBe(1);
    expect(answerDiagnostics(res,"haiku","high")).toContain("Model: haiku · high effort");
    expect(answerDiagnostics(res,"haiku","high")).toContain("Rejected DRAW lines: 1");
    expect(res.raw).not.toContain("{invalid}");
  });

  it("errors when the model sends nothing usable", async () => {
    await expect(runAnswer({ body: {}, frames: false, stream: fakeStream(["```\n---\n"]), onCmd: () => {} }))
      .rejects.toThrow("The model didn't send an explanation.");
  });

  it("speaks plain sentences the model sent outside the format (Tommy's test, 2026-12-19)", async () => {
    const cmds: Cmd[] = [];
    await runAnswer({ body: {}, frames: false, stream: fakeStream(["Yeah, Tommy, I repeated myself.\n"]), onCmd: (c) => cmds.push(c) });
    expect(cmds).toEqual([{ k: "say", t: "Yeah, Tommy, I repeated myself." }]);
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

it("delivers initial explanation and sketch while the rich scene is still streaming", async () => {
  const commands: Cmd[] = [];
  let finishScene!: () => void;
  const gate = new Promise<void>(resolve => { finishScene = resolve; });
  const stream: StreamFn = async (_body, _frames, on) => {
    on({ t:"text",s:'TITLE Blimp\nSAY Helium displaces heavier air.\nDRAW {"k":"arrow","p":[200,300,200,100]}\n' });
    await gate;
    on({ t:"text",s:'SAY Here is the detailed cutaway.\nDRAW {"k":"scene3d","replace":true,"area":[30,30,940,540],"objects":[{"type":"ellipsoid","size":[8,3,3]}]}\n' });
    on({t:"done"});
  };
  const task = runAnswer({body:{},frames:false,stream,onCmd:c=>commands.push(c)});
  expect(commands.map(c=>c.k)).toEqual(["title","say","arrow"]);
  finishScene();
  const result=await task;
  expect(commands.at(-1)).toMatchObject({k:"scene3d",replace:true});
  expect(result.spoken).toHaveLength(2);
});
