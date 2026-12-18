import { describe, expect, it } from "vitest";
import { buildRequest, DEEP_MODEL, FAST_MODEL, DEEPER_PROMPT, systemText } from "../src/prompt";

const settings = { fastModel: FAST_MODEL, deepModel: DEEP_MODEL, rate: 1, mode: "teach" as const, voice: "bm_george", wake: true, persona: "Call the user Tommy. Say Bingpot." };

describe("buildRequest", () => {
  it("fast answers use Haiku 5.5 with thinking off and low effort", () => {
    const r = buildRequest({ question: "what is a mutex", history: [], settings, deep: false });
    expect(FAST_MODEL).toBe("claude-haiku-5-5");
    expect(r.model).toBe("claude-haiku-5-5");
    expect(r.thinking).toEqual({ type: "disabled" });
    expect(r.output_config).toEqual({ effort: "low" });
    expect(r.max_tokens).toBeLessThanOrEqual(4000);
    expect(r.system.at(-1)!.cache_control).toEqual({ type: "ephemeral" });
    expect(r).not.toHaveProperty("tools");
    expect(r.messages.at(-1)).toEqual({ role: "user", content: "what is a mutex" });
  });

  it("uses the same Haiku with high effort and adaptive thinking for physical explanations", () => {
    for(const question of ["explain how a blimp works","how does a turbine work?","show me a water molecule","comment fonctionne un moteur?"]){
      const r=buildRequest({question,history:[],settings,deep:false});
      expect(r.model).toBe(FAST_MODEL);
      expect(r.output_config).toEqual({effort:"high"});
      expect(r).not.toHaveProperty("thinking");
      expect(r.max_tokens).toBe(10000);
      expect(systemText(r)).toContain("VISUAL QUALITY CONTRACT");
      expect(systemText(r)).toContain("ellipsoid");
      expect(systemText(r)).toContain("not just what they are called");
    }
    const fact=buildRequest({question:"how many days in a week?",history:[],settings,deep:false});
    expect(fact.output_config).toEqual({effort:"low"});
    expect(fact.thinking).toEqual({type:"disabled"});
  });

  it("deep answers use Sonnet 5.5 with adaptive thinking (no thinking field) and high effort", () => {
    const r = buildRequest({ question: DEEPER_PROMPT, history: [], settings, deep: true });
    expect(DEEP_MODEL).toBe("claude-sonnet-5-5");
    expect(r.model).toBe("claude-sonnet-5-5");
    expect(r).not.toHaveProperty("thinking");
    expect(r.output_config).toEqual({ effort: "high" });
    expect(r.max_tokens).toBeGreaterThanOrEqual(8000);
  });

  it("only sends thinking:disabled to Haiku models", () => {
    const r = buildRequest({ question: "q", history: [], settings: { ...settings, fastModel: "claude-sonnet-5-5" }, deep: false });
    expect(r).not.toHaveProperty("thinking");
  });

  it("system prompt teaches the line protocol and the board size", () => {
    const r = buildRequest({ question: "q", history: [], settings, deep: false });
    for (const s of ["TITLE", "SAY", "DRAW", "PAGE", "ZOOM", "BACK", "NOTE", "\"graph\"", "\"icon\"", "\"math\"", "\"plot\"", "\"bars\"", "\"scene3d\"", "\"svg\"", "KEEP", "1000", "600", "Screen frames", "DRAW is optional"]) expect(systemText(r)).toContain(s);
    const ideas = buildRequest({ question: "q", history: [], settings: { ...settings, mode: "ideas" }, deep: false });
    expect(systemText(ideas)).not.toEqual(systemText(r));
  });

  it("includes the personality and what's on the boards", () => {
    const r = buildRequest({ question: "zoom into the cache", history: [], settings, deep: false, boards: ["How DNS works", "Caching"] });
    expect(systemText(r)).toContain("Call the user Tommy. Say Bingpot.");
    expect(systemText(r)).toContain("KEEP");
    const last = r.messages.at(-1)!;
    expect(typeof last.content === "string" && last.content).toContain("How DNS works");
    expect(typeof last.content === "string" && last.content).toContain("zoom into the cache");
    const fresh = buildRequest({ question: "hi", history: [], settings, deep: false });
    expect(fresh.messages.at(-1)).toEqual({ role: "user", content: "hi" });
  });

  it("keeps the conversation in order, caches it, and adds remembered notes", () => {
    const history = Array.from({ length: 40 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", text: `t${i}` }));
    const r = buildRequest({ question: "now", history, settings, deep: false, notes: ["The user is a nursing student"] });
    expect(r.messages.length).toBeLessThanOrEqual(25);
    expect(r.messages[0].role).toBe("user");
    expect(r.messages.at(-2)).toEqual({ role: "assistant", content: [{ type: "text", text: "t39", cache_control: { type: "ephemeral" } }] });
    expect(r.messages.at(-1)).toEqual({ role: "user", content: "now" });
    expect(systemText(r)).toContain("The user is a nursing student");
  });
});

it("offers a more capable model at medium effort for interactive visual requests", () => {
  for (const fastModel of ["claude-sonnet-5-5", "claude-fable-5-2"]) {
    const r = buildRequest({question:"How does a blimp work?",history:[],settings:{...settings,fastModel},deep:false});
    expect(r.model).toBe(fastModel);
    expect(r.output_config).toEqual({effort:"medium"});
    expect(r).not.toHaveProperty("thinking");
  }
});
