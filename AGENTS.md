# Handoff notes for AI coding agents (Codex, ChatGPT, Claude Code, …)

Read this whole file before changing anything. README.md covers what ARS is and how to run it;
this file covers the rules, the decisions already made, and what to do next.

## The owner

Tommy builds ARS and tests it on his own Windows PC, and now also an Ubuntu laptop, by installing the build from GitHub Actions
(he does not build locally). He wants plain-language explanations and working results, and
judges ARS by using it: speed, how natural the voice is, and how good the drawings are.

## Build target — owner's standing instruction

**Windows and Linux desktop** (Tommy, 2026-12-18: "Windows only" was a first view; he wants a Linux version too).
One codebase, one repo: the few system-specific bits sit side by side behind `#[cfg(windows)]` / `#[cfg(target_os = "linux")]`.
CI builds both (`ARS-windows-installer`, `ARS-linux` with a .deb and an AppImage, built on Ubuntu 24.04 because the
bundled ONNX Runtime needs glibc 2.38+). On Linux: keys go in the desktop keyring (Secret Service; in memory only if no
keyring runs), folders are picked with the XDG portal picker, the microphone is allowed in WebKitGTK for the orb window
only, and pages open with xdg-open. On Wayland the global hotkey and screen capture are limited; clicking the orb and
"Hey ARS" work. Still: Tommy explicitly does not want a web version, standalone HTML playground, browser preview, or separate web build unless he asks for it. Do not build, publish, or upload those on routine changes. Keep the existing playground source for an explicit future request. The embedded webview frontend is required by the Tauri Windows installer; compiling that frontend as part of packaging Windows is not a separate web version. Keep fast unit tests, security checks and the real Windows application self-test.

## What ARS is

An always-on-top Windows tutor (Tauri 2 + TypeScript + Rust). An animated orange pixel orb sits on
the screen. Click it, press Ctrl+Alt+A or say "Hey ARS", ask a question. ARS looks at the screen,
answers out loud with a local voice and draws the explanation live on "explanation boxes"
(separate always-on-top windows), each drawing timed to the sentence it belongs to.

What Tommy has asked for so far (all built):
- **Speed is the #1 priority** (decided 2026-12-18): first sound right away, voice in ~1-2 s, 3D model in under ~8 s.
  Brain: Claude Haiku 5.5, thinking OFF, low effort (Tommy chose Haiku as the "logical brain"). "✦ Go deeper" re-asks
  Sonnet 5.5. GPT models still work with an OpenAI key (Codex's GPT-6.2 Sol switch on 2026-12-17 was reverted, because
  Haiku with thinking off was already the fastest setup and the 15 s silence came from the huge prompt, not the model).
- **Two windows** (Tommy's design): Haiku first speaks and draws a SIMPLE diagram in window 1, then (MODEL line) builds
  a detailed 3D model in window 2, built from the parts library. Haiku writes much faster than ARS speaks, so the 3D
  arrives while the voice is still explaining window 1. Window 3 = ZOOM close-up.
- **Keep context** of what was drawn in each window (describe.ts: DREW lines in memory, window contents in each question).
- **Instant first words**: short clips in ARS's own voice, pre-made at startup, played when a question ends.
- **Speed timer** in every answer's diagnostics (clip, API first text, first SAY, voice start, window 1, 3D, complete,
  voice end, and whether the 3D arrived before the voice finished). The last 30 answers are kept in a **speed log**
  (`src/speedlog.ts`, localStorage); Settings → "Speed log" shows it and copies it so Tommy can paste it into a chat.
- **Open web pages in the default browser** (OPEN line) and **read-only access to folders Tommy shares in Settings** (LIST/READ).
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

1. **API keys.** Tommy types them into ARS Settings only. They are stored in Windows
   Credential Manager (service `ARS`, users `anthropic-api-key` and `openai-api-key`, `src-tauri/src/secret.rs`) and read
   only by Rust (on Linux: the desktop keyring, same service and user names). It is never returned to the webview, logged, printed or committed. Never ask
   Tommy for the key and never put it in a chat, file or CI secret.
2. **No shell; reads only in shared folders; no file writes unless Tommy switches on "Computer freedom"** (one exception:
   the test logs, below).
   Computer freedom (Settings, OFF by default; Tommy's list item, built 2026-12-19) lets `computer.rs` READ/LIST his own
   folders (home, shared folders, other drives; never hidden/settings folders, AppData, system folders or secret-looking
   files), CREATE new files/folders there (create_new: never overwrites; no runnable types like .exe/.bat/.ps1/.desktop),
   and CHANGE or DELETE (to the Trash, `trash` crate) only after Tommy clicks Allow in the orb's bubble. Every action is
   logged on Settings → Activity. No mouse/keyboard control, no running programs. Tommy also asked (2026-12-18) for two
   earlier exceptions, both enforced by the guard: `folders.rs` may READ inside folders he picked with the system folder picker (list kept in
   the key store, user `allowed-folders`; never writes; refuses secret-looking files), and `browser.rs` may start
   the DEFAULT browser (explorer.exe on Windows, xdg-open on Linux) with one checked http(s) URL. Tommy: "not
   necessarily Firefox, any default browser". Nothing else. No Tauri fs, shell, dialog, opener, process or http plugins;
   no filesystem code in Rust; only `std::process::exit` from std::process. **Test logs** (Tommy, 2026-12-19: "record logs
   of each attempt … so I don't have to explain what was wrong"): `testlog.rs` writes only inside `<home>/ARS-logs/<run>/`
   with names it makes itself (`safe_name`), reads only that folder and `/var/crash` (text fields of apport crash reports
   of ARS's own processes), and moves runs beyond the newest 40 to the Trash. `browser.rs` may also open that folder
   (Settings → Test logs; the path comes from Rust). Screen frames are never written; API keys never reach the webview. Capabilities
   (`src-tauri/capabilities/default.json`) allow only `core:default`,
   `core:window:allow-start-dragging`, `core:window:allow-hide`. `npm run check:no-fs` enforces
   all of this in CI. If a change needs more, ask Tommy first and update the guard deliberately.
3. **Network.** The webview CSP allows no network hosts. Only Rust (`ask.rs`) goes online, to two
   hard-coded URLs (`https://api.anthropic.com/v1/messages`, `https://api.openai.com/v1/responses`), picked by the model
   ID (claude-… / gpt-…). Each provider only ever gets its own key. Rust builds the whole request from a small neutral
   body, so no tools, storage or other fields can be added from the webview. Models ship inside the app.
4. Screen frames stay in memory (ring buffer of 12, 1 fps; one per question on Wayland); never written to disk.
5. Don't open or edit the app-data folder on Tommy's PC (`%LOCALAPPDATA%\dev.ars.app`).
6. Git: work on a branch, don't push to `main` or merge without asking Tommy.

## Branches (important)

As of 2026-12-19 (afternoon), **current work is on branch `claude/ars-test-fixes`** (fixes from Tommy's first Ubuntu
test, plus test logs), on top of `claude/ars-full-list` → `claude/wayland-screenshots` →
`claude/speed-log-voice` → `claude/speed-two-windows` → `codex/visual-playground` (PR #3) → `claude/credential-manager` (PR #2).
`main` is the old v0. Continue on the newest branch unless Tommy asks to merge or use another branch.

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
  the Anthropic Messages API (or OpenAI Responses API for GPT IDs); secret.rs keys; watch.rs screen capture (xcap); tts.rs Kokoro voice via ONNX Runtime (ort).
```

The model answers in a line protocol, one command per line (full spec and examples in `src/prompt.ts`):
`TITLE`/`KEEP` (first line), `SAY <sentence>`, `DRAW <json>`, `MODEL <title>` (window 2, drawn at once), `FOCUS`,
`PAGE`, `ZOOM`, `BACK`, `NOTE`, `OPEN <url>`, `LIST <path>` / `READ <path>` (shared folders; main.ts runs them and
asks again with the results, at most 3 rounds).
DRAW kinds: graph, icon, math, plot, bars, sim, scene3d, svg, box, line, arrow, rect, circle, curve, path, text, clear.
scene3d objects include `{"type":"part","name":…}` from the parts library (`src/parts3d.ts`, names in `PART_NAMES`).
Adding a part = a builder in parts3d.ts + its name in protocol.ts + one line in the prompt + the test builds it.
Every DRAW is validated and clamped in `protocol.ts` before it reaches the board. Generic 3D animation uses bounded JSON geometry, groups, radial repeats, motion tracks and particle paths (`motion3d.ts`, `scene3d.ts`). No executable model output, network assets, or new capabilities. PAGE/ZOOM/FOCUS/BACK precede the SAY they affect. FOCUS revisits an actual existing board without erasing it. DRAW is optional and consecutive SAY lines are valid. The spoken/typed question takes priority: general questions never attach irrelevant frames, and screen-dependent questions may attach frames with user intent first. Screen marks use a separate transparent click-through layer, normalized 0–1000 coordinates, native bounds checks, no clicking, and 12 s expiry or earlier when explanation ends.

## Decisions already made (don't undo without a reason)

- **Voice runs natively in Rust** (`pocket.rs` Pocket TTS, the default since 2026-12-19; `tts.rs` Kokoro; ONNX Runtime 1.31 via `ort` 2.0.0-rc.15, model embedded with
  `include_bytes!` from `src-tauri/models/kokoro-q8.onnx`, fetched by `npm run models`). kokoro-js only does
  text → phonemes/tokens in the webview. Reason: ONNX Runtime's wasm helper threads crash inside WebView2
  ("Uncaught [object Event]"), which made the in-browser voice hang. Natural voice stays preferred; if local synthesis is unavailable, continue with captions and drawings rather than silently switching to the Windows voice. Bound native voice generation to one in-flight call and never wait indefinitely for playback.
- **Speech recognition stays in a web worker, single-threaded** for the same reason.
- **Brain: Claude Haiku 5.5** (Tommy's choice, 2026-12-18), thinking off and effort low for normal answers, 8,000 output
  tokens; "Go deeper" uses Sonnet 5.5 with effort high and 16,000 tokens. Tommy wants to stay on Haiku alone (one brain)
  and only add a second, visual brain if real timings show the 3D model can't keep up. GPT IDs still work with an OpenAI
  key (Responses API, effort low/medium, `store:false`); the earlier GPT-6.2 Sol switch (2026-12-17) was reverted.
  Rust strips tools and arbitrary request fields. No new paid calls for each visual. Model IDs are editable in Settings.
- **Progressive explanation:** quickly stream TITLE/KEEP, a useful SAY, and simple schematic marks while natural voice starts; the same stream continues generating the detailed 3D data. A validated `scene3d` with `replace:true` replaces a preliminary sketch only once its geometry is constructed, instead of wiping the board in advance. Graphs/2D and spoken-only answers remain valid. First line, SAY, playback and DRAW timings are shown in board diagnostics; the first real SAY is captioned immediately during local synthesis.
- Emergency quit Ctrl+Alt+Q is handled natively, and the forced-exit watchdog starts before window operations. Hotkey Ctrl+Alt+A (Ctrl+Alt+Space clashed with Claude desktop and crashed ARS); registration failure is non-fatal.
- Roamies (KenKaiii/Roamies) was a visual reference only; it's AGPL, so no code was copied. Keep it that way.
- Drawings are fitted into the speech: a batch finishes in the first ~60% of its sentence (`draw.ts` planBatch).

## Brain/provider architecture

- `src/prompt.ts` builds a provider-neutral request `{model, system[], messages[], max_tokens, deep}`. Keep the prompt
  SHORT (a test caps it): every word is read before the first word is spoken. It was cut from ~16.7k to ~8k characters.
- `src-tauri/src/ask.rs` checks it (`parse_request`), picks the provider from the model ID, and builds the Anthropic
  Messages body (thinking disabled for Haiku when not deep, effort low/high, prompt caching on the system prompt and
  the conversation, screen frames before the question) or the OpenAI Responses body (store:false, no tools).
- `sse.rs` understands both event streams. Raw API error text is never shown (it can quote the key).
- `secret.rs`: one Credential Manager entry per provider.

## Checking your work

- `npm test` (vitest), `npx tsc --noEmit`, `npm run check:no-fs`. The embedded frontend is built by Tauri when packaging Windows.
- Rust unit tests run on Linux too if ONNX Runtime is on hand: `ORT_LIB_LOCATION=<dir with libonnxruntime.so> ORT_PREFER_DYNAMIC_LINK=1 LD_LIBRARY_PATH=<same> cargo test --lib`
  (the `onnxruntime` wheel from PyPI has the .so). `ORT_SKIP_DOWNLOAD=1 cargo check` compiles without it.
- The full Tauri crate needs Windows (or GTK/WebKit on Linux) to compile; CI is the compile check.
- CI (`.github/workflows/build.yml`): a Linux job (deb + AppImage, non-blocking self-test under xvfb) and a Windows job.
  The Windows job runs unit tests and the security guard, then
  `cargo test` (incl. voice faster than real time), installer build, and an **app self-test**
  (`ARS_SELFTEST=1 ars.exe`) that loads voice + ears, speaks and transcribes a sentence, prints
  `=== ARS SELFTEST === … === END ===`, then presses the orb's ✕ and must exit (fails on timeout).
  Read that block in the job log after every change. The only uploaded normal-build artifact is `ARS-windows-installer`; standalone browser/playground builds and tests are opt-in only. The app self-test must complete the natural voice queue and quit cleanly.
- Look up the real run URL with `gh run list` before giving Tommy a link; don't guess it.

## Test logs (read these first when Tommy reports a problem)

Every run of ARS writes `~/ARS-logs/<YYYY-MM-DD_HH-MM-SS>/` (Settings → "Test logs", on by default; the "Test logs"
button opens the folder). `log.txt` has one line per event, `time [window] kind message`: start-up (versions, display
backend, how long voice and ears took), every question (`QUESTION q03 …`), whether a screenshot went with it, every line
the model sent (`model +1.23s …`, rejected lines marked), what went to which window, every spoken sentence, every
`{marker}` and whether it circled something, what the microphone heard and why it was used or ignored (echo, noise,
"wait"…), the follow-up window opening and closing, window pop-outs (asked vs actual position), 3D builds (objects, build
ms, WebGL renderer), errors with stacks from every window, and crashes. After each answer every open window saves a
picture (`NNN-qNN-window-N.png`). When a window's web process dies (Linux), Rust logs it, reloads the window and copies the
system's crash report (`crash-*.txt`, from /var/crash). Ask Tommy to connect the newest run's folder (or its zip) in chat.
Also (added after the second test): a `check` line after each answer (sentences, drawings, named drawings, {markers},
screen marks, and PROBLEMS in plain words: no drawing, nothing named, nothing pointed at, quiz with nothing on screen),
`memory` every 30 s (resident memory of ARS and each webview process, and free memory), `FROZEN` when the orb window
stops its 3-second heartbeat, Rust panics, `=== ARS quit ===` at a normal quit, and at the next start a `previous` line
when the last run did NOT end that way. Plain prose from the model is now spoken as SAY instead of failing the answer.

## Open items / ideas

- Not yet confirmed on Tommy's PC: tray icon, a box's ✕, 3D models and illustrations (verified headless and in CI only).
- Photo-realistic image generation isn't built (ARS draws SVG illustrations itself). Would need an image API,
  called from Rust like ask.rs, with the same key-handling rules.
- Cancelling (Esc) stops waiting, but the HTTP request finishes in the background.
- Ideas Tommy mentioned earlier: saved lessons. Screen annotation is implemented as a bounded click-through primary-monitor overlay; native Windows behavior still needs user confirmation.
- **Tommy's first Ubuntu test (2026-12-19, midday) and the fixes that followed (same branch):**
  - Crash: `WebKitWebProcess` SIGSEGV inside `libnvidia-eglcore.so.595` (NVIDIA driver), after "more detail on the 3D model"
    (3rd-5th question). Each 3D view used to make its own WebGL renderer and `forceContextLoss()` it when replaced. Now
    `scene3d.ts` `takeRenderer`/`giveBackRenderer` keep at most two per window and reuse them (Simulation3D too); hidden
    windows don't render. `watch_crashes` (lib.rs, `connect_web_process_terminated`) logs and reloads a crashed window; the
    orb treats it as closed and says so; after a crash 3D switches to "safe mode" for good (`ars.safe3d`: no antialiasing,
    1x pixels). Not proven to stop the driver crash: read the next log.
  - Reopening the 3D model wiped window 1: a SAY between MODEL and its DRAW ended "model mode", so the scene3d went to window
    1 (replace:true wiped it) and window 2 stayed empty. Now every scene3d/sim of an answer that opened window 2 goes there,
    and a scene3d never lands in a window that holds 2D drawings (it opens window 2). Self-test "lesson 1b" + CI grep.
  - Circling didn't happen: the voice reaches `{id}` at the start of its SAY, before that SAY's DRAW is handed to a window,
    so the id was unknown. Now it waits (up to 4 s) for the drawing. `{Name}` can also name a 3D part's "t": its label
    lights up (Scene3D.pointAt).
  - "Explain what is on my page" sent no screenshot (`wantsScreen` didn't know "my page"): widened; prompt says to mark
    the screen AND draw window 1 for screen questions.
  - "Listening for reply" but not listening: the follow-up window was 4 s and kept the tail of ARS's own voice in the
    recording; now 8 s (longer if Tommy is mid-sentence), restarts clean, the orb shows listening, says when it stops.
    Echo check is by word pairs (a single-word check dropped real follow-ups on the same topic); `stripEcho` keeps
    Tommy's words when they share a recording with ARS's voice; while ARS talks, recordings are cut every 6 s; a
    recording made while the last one is transcribed is queued, not dropped. Real microphone audio still untested.
  - 3D labels: names are HTML callouts in columns beside the model with a line to each part (were sprites floating above).
  - **Window layout standard (Tommy, 2026-12-19 evening): one column on the right side, window 1 at the top, 2 under it,
    3 under 2**, all the same size, 30% of the screen wide (576x323 on his 1920x1080 logical screen, was 480x316):
    `box_size` in lib.rs (test `three_boxes_fit_in_one_column_and_are_bigger_than_before`).
  - Second test log (same day): 7 answers, 3 drawings, no ids, no {markers}; the orb's web process was killed for memory
    (ExceededMemoryLimit) and its reload wiped the graph; the quiz was voice only. Fixes: `REMINDER` (prompt.ts) is
    appended to every question (Haiku follows the last message far better than the long system prompt) and only the
    last 6 exchanges are sent (it copied its own old voice-only answers). **Automatic pointing** (`autopoint.ts`): when a
    sentence has no {markers}, ARS finds what it mentions among drawn labels (diagram boxes, plot curves, bars, icons,
    texts, 3D parts) and circles it at that word; drawings without an id get one (`d7`); `id/part` circles one box,
    curve or bar (board `partsOf`). **Quiz cards** (`quiz.ts`): `QUIZ {"q","choices","answer"}` shows a card in window
    3 ("Quiz", `router.quiz()`), clickable or answered by voice ("B", "the second one", the choice's words); ARS decides
    right/wrong itself, keeps score, and asks the model to explain and ask the next (`answerPrompt`). Memory crash: not
    fixed yet, watch the `memory` lines.
  - Voices (Tommy, 2026-12-19): he picked Pocket TTS (Kyutai, CPU) and Chatterbox-Turbo (GPU), voices "Jean" and
    "Michael". **Pocket TTS is done and the default** (`src-tauri/src/pocket.rs`, a Rust port of KevinAHM's
    pocket_tts_onnx.py, checked against it sample by sample with no noise): int8 models (~125 MB) compiled in from
    `src-tauri/models/pocket/` (`npm run models`), voices = precomputed voice embeddings `src-tauri/voices/pocket-*.bin`
    (start marker + mimi_encoder output of the WAVs; Jean = EARS p010, CC BY-NC; Michael = VCTK p360, CC BY). Audio is
    streamed to the webview through a Tauri Channel (`pocket_say`), speaker.ts plays pieces as they arrive
    (`feedLive`); first sound ~200 ms after a sentence starts, RTF ~0.37 on 2 cores. No speed control (Kokoro only).
    Settings saved before it move to Pocket/Jean once (`voiceV` 2). **Chatterbox-Turbo NOT wired in**: measured q4 on
    CPU (2 cores) = 8 s for a 5 s sentence and its decoder isn't streaming, so first sound would be seconds late without
    a GPU; the GPU needs ONNX Runtime with CUDA + cuDNN installed on his PC. Tommy heard the samples (2026-12-19
    17:19) and decided: Pocket only for now, no Chatterbox.
    Hugging Face stays out of the app at runtime (models are fetched at build time only).
  - Log 2026-12-19 16:21 ("didn't draw anything or use any windows"): the first circle on his screen made tao panic
    (`event_loop.rs:459`, the never-shown overlay had no GDK window when "ignore clicks" was set); after that every
    window op failed silently (boards "at 0,0 0x0"). Fix: `show_screen_marks` realizes the overlay's GTK window first;
    the self-test now draws a screen circle and checks the windows (`lesson: screen mark shown, windows afterwards
    fine`, CI greps it). Same log: the orb's WebKit process grew to 7-11 GB (GPU leak on NVIDIA): orb + overlay now draw
    without the GPU (`HardwareAccelerationPolicy::Never`, `ARS_ORB_GPU=1` to undo) and the orb is capped at 30 fps.
    Window pictures no longer throw on a 0x0 window (they log "this window has no size" instead).
  - Log 2026-12-19 17:22 (first run with Pocket): the orb window's web process still grew ~3 GB / 30 s from the start,
    with nothing asked (7.6 GB at 30 s), and was killed at ~15 GB: GPU-off didn't help. Not reproduced here (flat
    ~200-340 MB at @2x, with a virtual microphone; ears can't load here). Likely the fan noise too. Added: a **memory
    probe** once per run, 20 s after the ears load, when idle (`memoryProbe` in main.ts): 15 s phases "everything
    running" / "orb animation stopped" / "microphone closed" / "running again", logged as one `memory probe` line, so
    the next log says which part grows. The orb draws at 10 fps when idle. After a crash-reload the orb brings back
    the last topic (windows + conversation) if it was used in the last 20 min (`orb_starts` command).
    "Gets dumber": rejected drawings (`DRAW {...} #flow`, copied from the `#id` in window descriptions, now taken as the
    id; a 2D `{"k":"flow","pts":...}` now becomes a dashed arrow/curve), markers naming graph nodes alone (`{u}` now
    resolves to `cycle/u` via `partOwner`), 3D names matched by single letters (partial matches need 4+ letters), no
    drawing on follow-ups (REMINDER now says a new idea gets a new drawing and {id} must exist). A question ends after
    1.6 s of quiet (was 1 s: cut him off). Thinking for Haiku: not added (latency; the failures were bugs).
  - Log 2026-12-19 18:14 ("way better"): the orb process still grew ~2.5 GB / 15 s and was killed 3 times in 9 min;
    the topic restore hid it. Probe: stopping the orb animation did NOT stop the growth. Now: the probe has 6 phases
    (10 s each: all / orb stopped / sound output paused / mic open but no speech recognition / mic closed / all again), starts
    5 s after the ears load, says "Checking memory… stay quiet" and "done"; it runs only on the first orb start, and the memory guard waits while it runs (on 2026-12-21 the guard restarted the orb mid-probe, so no result).
    **Memory guard**: every 10 s, if the biggest webview process grew 4+ GB since the orb started and ARS is idle (no
    recording), `restart_orb_process` (webkit2gtk `terminate_web_process`, feature v2_34) restarts the orb's process,
    which reloads and restores the topic (tested here). Screen marks: `"shape":"rect"`/`"box"` become a circle around
    the box; marks with an `"id"` wait until the voice says `{id}` (`revealScreenMark`), unnamed ones show at the end.
    After an OPEN, questions with "this/he/the page…" (`refersToOpenedPage`) get a screenshot for 3 min. Answers with
    3+ SAY and no drawing get one more round (`DRAW_NOW`, no speech) and the drawing appears while the voice talks
    (`Choreographer.drawNow`). "Bingpot!" removed (Tommy: cringe): persona, saved personas (`withoutCatchphrase`),
    spoken lines and the history sent to the model.
- **Built overnight 2026-12-19 on `claude/ars-full-list` (Tommy said: do the whole list, no stopping). CI-green on Windows +
  Linux, but NOT yet tried by Tommy; anything he reports wrong comes first:**
  - Ubuntu/Wayland: ARS runs through XWayland (`GDK_BACKEND=x11`, set in `prefer_x11_on_wayland` before GTK starts) so
    always-on-top and window positions work (GNOME ignores both for native Wayland apps). `ARS_NATIVE_WAYLAND=1` opts out.
  - Feedback notes (NOTE "Feedback: …") + Settings shows notes as an editable list; quiz only on request (prompt).
  - Visuals fit the question; Haiku picks 1-3 windows (prompt). Rust still caps at 3 windows.
  - Voice engine plug: `src/tts-engines.ts` + "Voice engine" setting (Pocket TTS default, Kokoro).
  - Daily API cost: Rust passes token counts (`sse::usage_of`, `AskEvent::Usage`); `src/cost.ts`; Settings → API cost.
  - Saved sessions (`src/sessions.ts`): each topic saved as a recipe; "pull up yesterday's calculus" adds the list to the
    question and Haiku answers `RESUME <n>`.
  - Named drawings: any DRAW may have `"id"`; `{id}` markers in SAY (not spoken) make the board circle it as the voice
    gets there (`board:point`), its window glows; same id replaces; `{"k":"erase","id":…}`. Pointing back: click/circle
    on a board → `ars:pointed` → ARS listens; the question carries what was pointed at.
  - Conversation mode (`src/intents.ts`, `mic.startConversation`): mic open while ARS talks + 4 s after; "wait"/"go"
    pause/resume (`speaker.pause/resume`), "stop", "say that again" (replays cached audio, no API call), "clear it".
    Echo guard: louder threshold while ARS talks + transcript-vs-its-own-sentences check.
  - Windows pop out of the orb and shrink back (`pop_from_orb` / `shrink_into_orb`, ~0.25 s, per-window animation
    generation). Multi-monitor: capture, screen marks and boards use the monitor the orb is on (`orb_monitor`).
  - Teach from material (`src/material.ts`, pdf.js in the webview): drop a PDF/.txt/.md on the orb; ARS gets the
    outline, asks where to start, then `PAGES a-b` (15 pages max per request).
  - Computer freedom (see hard rule 2).
  - Prompt: spoken questions may have recognizer mistakes; Haiku works out the meaning.
  Not built: flicking a window into the orb (only "clear it" / ✕ / New topic shrink it), mouse/keyboard control, moving
  or resizing OTHER apps' windows, picking a specific video online (ARS opens the search page). Clutter still parked.
- **Tommy's confirmed list (2026-12-18), for reference (now built, see above):**
  1. Interrupt by voice: today the orb or Esc cuts ARS off, but the mic is off while ARS talks. He wants to talk over it.
  2. No fixed number of windows: Haiku decides what the question needs (cap around 3-4), ideally planned up front.
  3. Visuals fit the question: a formula gets diagrams and the formula written out; 3D only when it helps (geometry, machines).
  4. Markers in the speech: every drawn piece gets a name, and SAY lines carry markers so ARS circles/points at the
     named piece exactly as the voice says it, and shifts emphasis (e.g. formula → graph, fading the old focus). Draw fast;
     sync the pointing, not the drawing speed.
  5. Point back: Tommy clicks or circles part of a drawing to ask about it, zoom in or add detail; the question carries
     what's on the board and what he pointed at.
  6. Feedback notes: after a session he tells ARS what to do better; ARS keeps it in a notes file read with every question
     (NOT rewriting its own code), plus a Settings page to view, edit and delete those notes.
  7. Voice swap: the TTS model behind one setting so Kokoro can be swapped (e.g. Orpheus, Apache-2.0 code, Llama-based
     weights: ship the Llama licence and credit). Keep Kokoro for now.
  8. Multi-monitor: ARS watches the screen its orb sits on; dragging the orb to another monitor switches to that one
     (capture and boards are primary-display only today).
  Parked, fix undecided: clutter (drawings land on top of each other because the model picks coordinates blind; Tommy
  rejected fixed layout slots). Done 2026-12-18: speed log, speech-friendly SAY rules, this notes cleanup.
- Next planned (2026-12-18): measure real speed on Tommy's PC with the timer, then grow the parts library from the
  topics he actually asks about. Optional later: GPT-Image-2.5 Flare as a "show me a real picture" extra (window 3),
  never the main visual (~12-15 s, flat image, no streaming).
- **Wayland (Ubuntu's default, no Xorg session on newer Ubuntu):** ARS's windows run through XWayland (see above). Every capture goes through the system screenshot
  portal (flash, sound, saved file). So on Wayland `start_watch` runs no 1 fps loop; `ask_stream` takes ONE frame when
  the question needs the screen (2026-12-18, Tommy saw ARS "spamming screenshots"). Turning the eye off now sticks:
  asking a question no longer switches watching back on until Tommy clicks the eye again.
- **After Tommy's Dec 23 evening test (4K laptop, 1920x1080 at 200%):**
  - Text and windows are sized against the screen, never in fixed pixels: `src/readable.ts` (`--u`, `readableSize`) and
    `box_size` in lib.rs. Diagrams wrap labels and pick the layout with the biggest text (`layout.ts`). Windows are 42% of
    the screen wide with one or two open; when window 3 opens all shrink to fit the column (`relayout`). A box he moved
    or resized is left alone.
  - The Go deeper button and the Teach me / Think with me setting are gone. Asking for more detail or a correction
    (`wantsDepth` in intents.ts) goes to the deep model by itself.
  - A new 3D model always replaces the old one (they were drawn on top of each other) and is always called `model`.
  - Finished, still 3D models are no longer redrawn constantly; moving ones at 30 fps (laptop fan).
  - Every 3D model in his logs up to then was Haiku with thinking off (3-12 objects, 2-4 s): that's why they looked wrong.
- **Linux lessons (2026-12-19, ARS run under GNOME's Mutter, headless Wayland + XWayland, plus Xvfb):**
  - A tao/GTK window that hasn't been shown yet reports outer_size 0 x 0 and a stale position (they're only learned from
    the window manager's configure events). Never size or place a hidden window from its own outer_size: use the design
    sizes (`full_size`). That bug put the boxes at the right edge, shrunk to their minimum size and stacked.
  - Windows created on demand (boxes 2 and 3) load their page asynchronously; events emitted before their listeners exist
    are lost (boxes 2/3 were empty on Linux). Boxes emit `ars:board-ready`; the orb awaits it (`boardReady`, 8 s max).
  - WebKitGTK sets the speech recognizer up very slowly (minutes; Windows: seconds), then transcribes fast. Don't give up
    early on Linux (mic.ts: 600 s). graphOptimizationLevel "basic" cut the set-up by ~30%. A native recognizer in Rust
    (like the voice) would fix this for good.
  - `WEBKIT_DISABLE_DMABUF_RENDERER=1` is set on Linux (NVIDIA + WebKitGTK blank windows); WebGL 3D still renders.
  - `JSC_useOMGJIT=0` is set on Linux (2026-12-23): WebKit's top WebAssembly optimizer leaked 9-18 GB in the orb window
    while the speech recognizer (WebAssembly) ran. With it off, Tommy's laptop stayed at 660-715 MB for 9.5 minutes and
    transcribed in 0.65-1.0 s. Don't remove it without a new laptop test; the log's `start` line shows the value.
  - WebKitGTK web storage is ~5 MB per app: keep saved data small (sessions <= 1.5 MB).
  - To test like this: `mutter --wayland --headless --virtual-monitor 1920x1200`, run ARS with WAYLAND_DISPLAY,
    DISPLAY (Xwayland) and XDG_SESSION_TYPE=wayland, `ARS_SELFTEST=1 ARS_SELFTEST_HOLD=30`, inspect with xdotool/xprop
    and `import -window`. The self-test's scripted lesson checks window places, all three windows' drawings, saved
    sessions, "say that again", "clear it" and a PDF.
- Browser opening, the folder pickers and the key stores are only compile-checked by CI on each system; Tommy tests them by hand.
- The Linux self-test is non-blocking until it's proven on CI (no sound card or desktop keyring there).
