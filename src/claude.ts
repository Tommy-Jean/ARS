import { askClaude } from "./keystore";
import { parseLesson } from "./sanitize";
import type { Lesson, Mode, Settings } from "./types";

export const DEFAULT_MODEL = "claude-sonnet-5-5";

const TEACH_RULES = `You are ARS, a live teacher and visual explainer. The learner talks to you and may show you their screen.
You answer ONLY by calling the "present" tool.

How to teach:
- Speak naturally, as a patient tutor sitting next to the learner. Each step's "say" is 1-3 short sentences meant to be read aloud: no markdown, no bullet characters, no emojis, spell out symbols that don't read well.
- Pick the smallest number of steps that makes the idea click: 1-2 for a simple question, 3-7 for a real concept. Build up from intuition to detail. End with a one-line takeaway or a question that checks understanding.
- Every step should usually have a "svg" that shows what you're saying at that moment. The visuals should build on each other so the learner watches the idea assemble.
- If a screenshot is attached, ground your answer in what is actually visible. Use "highlights" (boxes in 0-1 coordinates of the screenshot, origin top-left) to point at the exact things you mention. Never invent UI that isn't there.
- If the question is unclear, ask ONE clarifying question as a single step.`;

const IDEAS_RULES = `You are ARS, a creative partner helping the user develop their ideas, spoken aloud.
You answer ONLY by calling the "present" tool.

How to help:
- Be concrete and opinionated, not generic. Offer a few distinct directions, say which you'd pick and why, and name the riskiest assumption.
- Use the visuals to organise thinking: a mind map, a 2x2, a roadmap, a sketch of the idea. Each step's "say" is 1-3 short sentences read aloud: no markdown, no emojis.
- 3-6 steps. Finish with the single best next action.
- If a screenshot is attached, use what's visible as context for the idea.`;

const TOOL_RULE = `Always answer by calling the "present" tool exactly once. Never reply with plain text outside the tool call.`;

const SVG_RULES = `SVG rules for "svg": a complete <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450"> element, self-contained. Transparent background (the app is dark): use light strokes and text (#e8ecf3), accent colors #6ea8fe, #7ee0b0, #ffcf6e, #ff8f8f. Text at least 18px, font-family sans-serif. No <script>, no event handlers, no external links or images. Animate with SMIL (<animate>, <animateTransform>) or CSS @keyframes inside the svg so things appear in the order you mention them (use begin/animation-delay).`;

const PRESENT_TOOL = {
  name: "present",
  description:
    "Present the answer as a sequence of steps. Each step is spoken aloud while its visual is shown.",
  input_schema: {
    type: "object",
    properties: {
      title: { type: "string", description: "Short title of the lesson." },
      steps: {
        type: "array",
        items: {
          type: "object",
          properties: {
            say: { type: "string", description: "What to say aloud for this step." },
            svg: { type: "string", description: SVG_RULES },
            highlights: {
              type: "array",
              description: "Boxes on the attached screenshot, 0-1 coordinates.",
              items: {
                type: "object",
                properties: {
                  x: { type: "number" },
                  y: { type: "number" },
                  w: { type: "number" },
                  h: { type: "number" },
                  label: { type: "string" },
                },
                required: ["x", "y", "w", "h"],
              },
            },
          },
          required: ["say"],
        },
      },
    },
    required: ["title", "steps"],
  },
} as const;

export interface Turn {
  role: "user" | "assistant";
  text: string;
}

export interface AskArgs {
  question: string;
  mode: Mode;
  history: Turn[];
  /** base64 JPEG/PNG of the screen, if the learner wants ARS to look. */
  screenshot?: { mediaType: "image/jpeg" | "image/png"; data: string };
  settings: Settings;
  signal?: AbortSignal;
}

export function buildRequest(a: AskArgs) {
  const system = `${a.mode === "teach" ? TEACH_RULES : IDEAS_RULES}\n\n${SVG_RULES}\n\n${TOOL_RULE}`;
  const content: unknown[] = [];
  if (a.screenshot) {
    content.push({
      type: "image",
      source: { type: "base64", media_type: a.screenshot.mediaType, data: a.screenshot.data },
    });
  }
  content.push({ type: "text", text: a.question });

  const messages = [
    ...a.history.slice(-8).map((t) => ({ role: t.role, content: t.text })),
    { role: "user", content },
  ];
  return {
    model: a.settings.model || DEFAULT_MODEL,
    max_tokens: 8000,
    system,
    tools: [PRESENT_TOOL],
    // Not forced: newer models (e.g. Sonnet 5.5) reject tool_choice "any"/"tool" with a 400.
    // TOOL_RULE in the system prompt makes the model answer through the tool instead.
    tool_choice: { type: "auto" },
    messages,
  };
}

function abortError(): Error {
  return new DOMException("The request was cancelled.", "AbortError");
}

/** Reject as soon as `signal` fires, even though the request itself can't be cancelled. */
function raceAbort<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return p;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/**
 * Ask Claude for a lesson. The request goes to the desktop shell, which adds the
 * API key (kept in Windows Credential Manager) and makes the call.
 * `send` is injectable for tests.
 */
export async function ask(
  a: AskArgs,
  send: (body: unknown) => Promise<string> = askClaude,
): Promise<Lesson> {
  if (a.signal?.aborted) throw abortError();
  const text = await raceAbort(send(buildRequest(a)), a.signal);
  const data = JSON.parse(text);
  const block = (data.content ?? []).find(
    (b: { type: string; name?: string }) => b.type === "tool_use" && b.name === "present",
  );
  if (!block) throw new Error("The model did not return a lesson.");
  return parseLesson(block.input);
}
