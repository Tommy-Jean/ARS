import { describe, expect, it } from "vitest";
import { buildRequest, DEEP_MODEL, FAST_MODEL, DEEPER_PROMPT, systemText } from "../src/prompt";

const settings = { fastModel: FAST_MODEL, deepModel: DEEP_MODEL, rate: 1, mode: "teach" as const, voice: "bm_george", wake: true, persona: "Call the user Tommy. Say Bingpot." };

describe("OpenAI Responses request", () => {
  it("uses GPT-6.2 Sol with low effort, no stored response or tools", () => {
    const r = buildRequest({ question: "what is a mutex", history: [], settings, deep: false });
    expect(r.model).toBe("gpt-6.2-sol");
    expect(r.reasoning).toEqual({ effort: "low" });
    expect(r.max_output_tokens).toBe(4000);
    expect(r.store).toBe(false);
    expect(r.stream).toBe(true);
    for (const k of ["tools", "thinking", "output_config", "messages", "system", "max_tokens", "temperature", "top_p"]) expect(r).not.toHaveProperty(k);
    expect(r.input[0].role).toBe("developer");
    expect(r.input.at(-1)).toEqual({ role: "user", content: "what is a mutex" });
  });

  it("keeps low reasoning effort for visual requests but offers a larger output budget", () => {
    for (const question of ["explain how a blimp works", "how does a turbine work?", "show me a water molecule", "comment fonctionne un moteur?"]) {
      const r = buildRequest({question,history:[],settings,deep:false});
      expect(r.reasoning).toEqual({effort:"low"});
      expect(r.max_output_tokens).toBe(10000);
      for (const s of ["PROGRESSIVE EXPLANATION","short, useful SAY","preliminary sketch",'"replace":true',"VISUAL QUALITY CONTRACT","ellipsoid","not just what they are called"]) expect(systemText(r)).toContain(s);
    }
    expect(buildRequest({question:"how many days in a week?",history:[],settings,deep:false}).max_output_tokens).toBe(4000);
  });

  it("deep answers use the same Sol at medium effort", () => {
    const r = buildRequest({ question: DEEPER_PROMPT, history: [], settings, deep: true });
    expect(DEEP_MODEL).toBe("gpt-6.2-sol");
    expect(r.model).toBe(DEEP_MODEL);
    expect(r.reasoning).toEqual({ effort: "medium" });
    expect(r.max_output_tokens).toBe(16000);
  });

  it("system prompt teaches the line protocol and the board size", () => {
    const r = buildRequest({ question: "q", history: [], settings, deep: false });
    for (const s of ["TITLE", "SAY", "DRAW", "PAGE", "ZOOM", "BACK", "NOTE", '"graph"', '"icon"', '"math"', '"plot"', '"bars"', '"scene3d"', '"svg"', "KEEP", "1000", "600", "Screen frames", "DRAW is optional"]) expect(systemText(r)).toContain(s);
    expect(systemText(buildRequest({question:"q",history:[],settings:{...settings,mode:"ideas"},deep:false}))).not.toEqual(systemText(r));
  });

  it("includes personality and actual board IDs after the question", () => {
    const r = buildRequest({ question: "zoom into the cache", history: [], settings, deep: false, boardSlots:[{box:3,title:"Caching",active:true}] });
    expect(systemText(r)).toContain("Call the user Tommy. Say Bingpot.");
    expect(r.input.at(-1)!.content).toMatch(/^zoom into the cache/);
    expect(r.input.at(-1)!.content).toContain('box 3 "Caching" (active)');
  });

  it("keeps a stable cacheable developer prefix and conversation bounded and ordered", () => {
    const history = Array.from({ length: 40 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", text: `t${i}` }));
    const r = buildRequest({ question: "now", history, settings, deep: false, notes: ["The user is a nursing student"] });
    expect(r.input.length).toBeLessThanOrEqual(28);
    expect(r.input[0].role).toBe("developer");
    expect(r.input.find(m=>m.role!=="developer")?.role).toBe("user");
    expect(r.input.at(-2)).toEqual({ role: "assistant", content: "t39" });
    expect(r.input.at(-1)).toEqual({ role: "user", content: "now" });
    expect(systemText(r)).toContain("The user is a nursing student");
    const next=buildRequest({question:"another",history:[],settings,deep:false});
    expect(r.input.slice(0,2)).toEqual(next.input.slice(0,2));
  });
});
