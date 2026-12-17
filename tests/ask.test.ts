import { describe, expect, it, vi } from "vitest";
import { ask, buildRequest, type AskArgs } from "../src/claude";

const base: AskArgs = {
  question: "why is the sky blue",
  mode: "teach",
  history: [],
  settings: { model: "", rate: 1 },
};

const goodResponse = JSON.stringify({
  content: [{ type: "tool_use", name: "present", input: { title: "Sky", steps: [{ say: "Scattering." }] } }],
});

describe("ask (key handled in Rust)", () => {
  it("sends the request body through the injected sender and parses the lesson", async () => {
    const send = vi.fn().mockResolvedValue(goodResponse);
    const lesson = await ask(base, send);
    expect(lesson.title).toBe("Sky");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toEqual(buildRequest(base));
  });

  it("request body contains no key material", () => {
    expect(JSON.stringify(buildRequest(base))).not.toMatch(/api[-_]?key|sk-ant/i);
  });

  it("throws a clear error when the model returns no lesson", async () => {
    await expect(ask(base, async () => JSON.stringify({ content: [] }))).rejects.toThrow(
      "The model did not return a lesson.",
    );
  });

  it("surfaces sender errors as Error (Tauri rejects with plain strings)", async () => {
    await expect(
      ask(base, () => Promise.reject(new Error("Claude API error 401: invalid x-api-key"))),
    ).rejects.toThrow("Claude API error 401");
  });

  it("rejects with AbortError immediately when aborted mid-request", async () => {
    const ctl = new AbortController();
    const never = new Promise<string>(() => {});
    const p = ask({ ...base, signal: ctl.signal }, () => never);
    ctl.abort();
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
  });

  it("rejects with AbortError without sending if already aborted", async () => {
    const ctl = new AbortController();
    ctl.abort();
    const send = vi.fn();
    await expect(ask({ ...base, signal: ctl.signal }, send)).rejects.toMatchObject({ name: "AbortError" });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("request shape for models that reject forced tool use", () => {
  it("does not force tool_choice (Sonnet 5.5 and others return 400 for any/tool)", () => {
    expect(buildRequest(base).tool_choice).toEqual({ type: "auto" });
  });

  it("tells the model in the system prompt to answer by calling the present tool", () => {
    expect(buildRequest(base).system).toMatch(/calling the "present" tool exactly once/i);
  });
});
