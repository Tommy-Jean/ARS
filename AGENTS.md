# Handoff notes for AI coding agents (Codex, ChatGPT, Claude Code, …)

Read this whole file before changing anything. README.md covers what ARS is and how to run it;
this file covers the rules, the decisions already made, and what to do next.

## The owner

Tommy builds ARS and tests it on his own Windows PC by installing the build from GitHub Actions
(he does not build locally). He wants plain-language explanations and working results, and
judges ARS by using it: speed, how natural the voice is, and how good the drawings are.

## Build target — owner's standing instruction

**Windows desktop only by default.** Tommy explicitly does not want a web version, standalone HTML playground, browser preview, or separate web build unless he asks for it. Do not build, publish, or upload those on routine changes. Keep the existing playground source for an explicit future request. The embedded webview frontend is required by the Tauri Windows installer; compiling that frontend as part of packaging Windows is not a separate web version. Keep fast unit tests, security checks and the real Windows application self-test.

## What ARS is

An always-on-top Windows tutor (Tauri 2 + TypeScript + Rust). An animated orange pixel orb sits on
the screen. Click it, press Ctrl+Alt+A or say "Hey ARS", ask a question. ARS looks at the screen,
answers out loud with a local voice and draws the explanation live on "explanation boxes"
(separate always-on-top windows), each drawing timed to the sentence it belongs to.

What Tommy has asked for so far (all built):
- First words in under ~2 s (Claude Haiku 5.5, no thinking). "✦ Go deeper" re-asks Sonnet 5.5 with thinking.
- Natural local voice (Kokoro: George default, Fable, Emma, Heart), "Hey ARS" wake word, local speech recognition.
- Screen watching starts when you talk to it. ARS must stay capturable by OBS/Discord/NVIDIA
  (do NOT set contentProtected); it blanks its own windows out of the frames it sends.
- Orange / dark-orange theme, original pixel orb (not the JARVIS artwork).
- Rich visuals: diagrams, icons, formulas, plots, bar charts, 3D models, drawn illustrations ("draw a cookie").
- Sub-concepts open in box 2/3 (ZOOM / BACK). Follow-up questions keep the boards (KEEP); a new subject wipes them (TITLE).
- Memory across restarts and notes ("remember that…").
- Personality: chill friend, light humour, calls him Tommy now and then, says "Bingpot!" instead of
  "bingo"/"exactly" (often, not every answer). Editable in Settings → Personality.
- Quitting must always work: ✕ on the orb, tray icon → Quit ARS.

## Hard rules (security; Tommy asked for these, keep them)

1. **The Anthropic API key.** Tommy types it into ARS Settings only. It is stored in Windows
   Credential Manager (service `ARS`, user `anthropic-api-key`, `src-tauri/src/secret.rs`) and read
   only by Rust. It is never returned to the webview, logged, printed or committed. Never ask
   Tommy for the key and never put it in a chat, file or CI secret.
2. **No file / drive / shell access.** No Tauri fs, shell, dialog, opener, process or http plugins;
   no filesystem code in Rust; only `std::process::exit` from std::process. Capabilities
   (`src-tauri/capabilities/default.json`) allow only `core:default`,
   `core:window:allow-start-dragging`, `core:window:allow-hide`. `npm run check:no-fs` enforces
   all of this in CI. If a change needs more, ask Tommy first and update the guard deliberately.
3. **Network.** The webview CSP allows no network hosts. Only Rust (`ask.rs`) goes online, to one
   hard-coded URL (`https://api.anthropic.com/v1/messages`). Models ship inside the app.
4. Screen frames stay in memory (ring buffer of 12, 1 fps); never written to disk.
5. Don't open or edit the app-data folder on Tommy's PC (`%LOCALAPPDATA%\dev.ars.app`).
6. Git: work on a branch, don't push to `main` or merge without asking Tommy.

## Branches (important)

As of 2026-12-17, **current visual and assistant work is on branch `codex/visual-playground` (PR #3), based on `claude/credential-manager` (PR #2), not on `main`.**
`main` is the old v0. Continue on PR #3 unless Tommy asks to merge or use another branch.

## How it fits together

```
orb window (index.html, src/main.ts)           explanation boxes (board.html, src/board.ts)
  mic.ts + vad.ts + wake.ts + asr.worker.ts      "board", "board-2", "board-3" windows
    (Moonshine, in-browser, single-threaded)     pen renderer on a canvas; 3D (scene3d.ts, three.js)
  prompt.ts builds the request                   overlaid as WebGL views; SVG illustrations
  session.ts streams lines via Rust ask_stream   sanitised by svgclean.ts, pen-traced, then faded in
  protocol.ts parses each line                   layout.ts / plot.ts: dagre graphs, Lucide icons,
  choreo.ts: SAY → speaker.ts (voice),           MathJax formulas, math.js plots, bars
             DRAW → board:play, timed to speech
  boxes.ts: which box gets the drawing, what's on screen (KEEP/TITLE/ZOOM/BACK)
  memory.ts: history (12 exchanges) + notes in localStorage
Rust (src-tauri/src): lib.rs commands, windows, tray, hotkey, quit; ask.rs + sse.rs streaming to
  Anthropic; secret.rs key; watch.rs screen capture (xcap); tts.rs Kokoro voice via ONNX Runtime (ort).
```

The model answers in a line protocol, one command per line (full spec and examples in `src/prompt.ts`):
`TITLE`/`KEEP` (first line), `SAY <sentence>`, `DRAW <json>`, `PAGE`, `ZOOM`, `BACK`, `NOTE`.
DRAW kinds: graph, icon, math, plot, bars, sim, scene3d, svg, box, line, arrow, rect, circle, curve, path, text, clear.
Every DRAW is validated and clamped in `protocol.ts` before it reaches the board. Generic 3D animation uses bounded JSON geometry, groups, radial repeats, motion tracks and particle paths (`motion3d.ts`, `scene3d.ts`). No executable model output, network assets, or new capabilities. PAGE/ZOOM/FOCUS/BACK precede the SAY they affect. FOCUS revisits an actual existing board without erasing it. DRAW is optional and consecutive SAY lines are valid. The spoken/typed question takes priority: general questions never attach irrelevant frames, and screen-dependent questions may attach frames with user intent first. Screen marks use a separate transparent click-through layer, normalized 0–1000 coordinates, native bounds checks, no clicking, and 12 s expiry or earlier when explanation ends.

## Decisions already made (don't undo without a reason)

- **Voice runs natively in Rust** (`tts.rs`, ONNX Runtime 1.31 via `ort` 2.0.0-rc.15, model embedded with
  `include_bytes!` from `src-tauri/models/kokoro-q8.onnx`, fetched by `npm run models`). kokoro-js only does
  text → phonemes/tokens in the webview. Reason: ONNX Runtime's wasm helper threads crash inside WebView2
  ("Uncaught [object Event]"), which made the in-browser voice hang. Natural voice stays preferred; if local synthesis is unavailable, continue with captions and drawings rather than silently switching to the Windows voice. Bound native voice generation to one in-flight call and never wait indefinitely for playback.
- **Speech recognition stays in a web worker, single-threaded** for the same reason.
- Haiku simple requests: `thinking: {type: "disabled"}`, `output_config.effort: "low"`, max_tokens 4000. Explicit teaching/visual explanations use the same Haiku with high effort, default adaptive thinking, and max_tokens 10000 so it can plan detailed visuals. The board Stats button shows model/effort, time to DRAW, accepted/rejected commands, and local renderer skips; no raw sensitive content is logged.
  Sonnet (deep): no thinking field, effort "high", 16000. Settings allow Sonnet 5.5 or Fable 5.2 as the interactive model (medium effort on teaching questions); no default/provider change without Tommy’s decision. Prompt caching on the system prompt and history.
  No `tool_choice` (it returned 400 on Sonnet 5.5).
- Emergency quit Ctrl+Alt+Q is handled natively, and the forced-exit watchdog starts before window operations. Hotkey Ctrl+Alt+A (Ctrl+Alt+Space clashed with Claude desktop and crashed ARS); registration failure is non-fatal.
- Roamies (KenKaiii/Roamies) was a visual reference only; it's AGPL, so no code was copied. Keep it that way.
- Drawings are fitted into the speech: a batch finishes in the first ~60% of its sentence (`draw.ts` planBatch).

## Switching the AI model (e.g. to OpenAI)

The "brain" is only in three places:
- `src-tauri/src/ask.rs`: the URL, headers (`x-api-key`, `anthropic-version`) and the SSE event shape
  (`content_block_delta` / `text_delta`, parsed in `sse.rs`). Screen frames are attached as Anthropic
  image blocks in `watch.rs::attach_frames`.
- `src/prompt.ts`: request body (system blocks, cache_control, thinking/effort fields, model names in `types.ts`/`settings.ts`).
- `secret.rs`: the Credential Manager entry name.
The line protocol is plain text, so any model that follows the system prompt works; the rest of the app
doesn't change. Keep rule 3: one hard-coded URL, only from Rust, key never in the webview.

## Checking your work

- `npm test` (vitest), `npx tsc --noEmit`, `npm run check:no-fs`. The embedded frontend is built by Tauri when packaging Windows.
- The full Tauri crate needs Windows (or GTK/WebKit on Linux) to compile; CI is the compile check.
- CI (`.github/workflows/build-windows.yml`): a single Windows job runs unit tests and the security guard, then
  `cargo test` (incl. voice faster than real time), installer build, and an **app self-test**
  (`ARS_SELFTEST=1 ars.exe`) that loads voice + ears, speaks and transcribes a sentence, prints
  `=== ARS SELFTEST === … === END ===`, then presses the orb's ✕ and must exit (fails on timeout).
  Read that block in the job log after every change. The only uploaded normal-build artifact is `ARS-windows-installer`; standalone browser/playground builds and tests are opt-in only. The app self-test must complete the natural voice queue and quit cleanly.
- Look up the real run URL with `gh run list` before giving Tommy a link; don't guess it.

## Open items / ideas

- Not yet confirmed on Tommy's PC: tray icon, a box's ✕, 3D models and illustrations (verified headless and in CI only).
- Photo-realistic image generation isn't built (ARS draws SVG illustrations itself). Would need an image API,
  called from Rust like ask.rs, with the same key-handling rules.
- Cancelling (Esc) stops waiting, but the HTTP request finishes in the background.
- Ideas Tommy mentioned earlier: saved lessons. Screen annotation is implemented as a bounded click-through primary-monitor overlay; native Windows behavior still needs user confirmation.
