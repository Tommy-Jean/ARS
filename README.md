# ARS

A live teacher and visual explainer. Talk to it, let it look at your screen, and it explains
out loud while it draws the idea (diagrams, animations, and boxes pointing at things on your screen).

**Status: v0.** Windows desktop app built with Tauri 2 + TypeScript. Claude is the brain.
**Working on this code (human or AI agent)? Read [AGENTS.md](AGENTS.md) first**: rules, decisions and next steps.

## How it works

```
 the orb (always on top)                   explanation boxes (always on top)
   click / Ctrl+Alt+A / "Hey ARS"          ┌ title ··· ✦ Go deeper ✕ ┐  ┌ box 2 (PAGE) ┐
   → listens (local Moonshine)             │  pen draws each sentence │  │              │
   → starts watching the screen            │  while it is spoken      │  │              │
                                           └──────────────────────────┘  └──────────────┘
 question ─> Rust: key from Credential Manager + recent screen frames ─> Claude (streaming)
          <─ TITLE / SAY / DRAW / PAGE lines
             SAY  → local Kokoro voice, sentence by sentence (next one generated while this one plays)
             DRAW → queued with its sentence, drawn across exactly the time that sentence takes
             PAGE → continues on a second box
```

- **Rich visuals**: auto-laid-out diagrams (dagre), 2,500 line icons (Lucide), typeset formulas incl. chemistry
  (MathJax via tex2svg-webworker), function plots (math.js sandbox), bar charts, live 3D models (three.js)
  and detailed illustrations the model draws as SVG (sanitised). Drawn with the pen.
- **AI-authored animated scenes**: generic 3D lofted meshes, swept curves, custom colors, radial repetition, nested moving groups, keyframes, illustrative path particles, and local play/pause/speed controls. Claude describes these as validated JSON; no executable model output or external assets. Motion is schematic unless a physics preset is used.
- **Follow-ups keep the drawings**: KEEP adds to the boards on screen, TITLE (new subject) wipes them.
- **Personality**: editable in Settings.
- **Sub-concepts get their own window**: ZOOM opens explanation box 2 or 3, BACK returns to the overview.
- **Memory**: the conversation is kept across restarts (↺ starts a new topic); facts you ask ARS to remember are
  kept as notes (Settings shows and forgets them).
- **Adaptive visual effort**: Claude Haiku 5.5 handles quick facts with low effort and thinking off; explicit explanation/visual requests use high effort and adaptive thinking with a larger token budget. ✦ Go deeper: Sonnet 5.5. Stats on the explanation board shows actual model, effort, command-receipt times, accepted/rejected drawings and per-board renderer skips. Complex questions may take longer and use more tokens.
- **Voice**: Kokoro-82M on your PC, run natively in Rust (George, Fable, Emma, Heart). Falls back to Windows voices.
- **Ears**: Moonshine on your PC, with a voice-activity detector. "Hey ARS" is matched on short local
  transcripts; audio never leaves the PC. Say "Hey ARS, what is…" in one breath, or pause after "Hey ARS".
- **Screen**: 1 frame/s while watching, in memory only; up to 3 recent frames go with a question.
  ARS blanks out its own windows in those frames, but stays visible to OBS, Discord, NVIDIA and screen shares.
- Code: `src/main.ts` (orb window), `src/orb.ts` (pixel orb), `src/speaker.ts` + `src-tauri/src/tts.rs` (voice),
  `src/mic.ts`, `src/vad.ts`, `src/wake.ts`, `src/asr.worker.ts` (ears), `src/choreo.ts` (speech ↔ drawing sync),
  `src/board.ts` (pen), `src/scene3d.ts` (3D), `src/svgclean.ts`, `src/boxes.ts`, `src/memory.ts`, `src/protocol.ts`,
  `src/prompt.ts`, `src/session.ts`. Rust: `lib.rs`, `ask.rs`, `sse.rs`, `watch.rs`, `secret.rs`, `tts.rs`.

## Run it

Needs Node 20+, Rust, and an Anthropic API key (entered in the app's ⚙ Settings).

```bash
npm install
npm run models      # once: downloads the voice + speech models into public/ (~190 MB)
npm test            # unit tests
npm run test:voice  # loads the real models: Kokoro speaks, Moonshine transcribes
npm run dev         # UI only, in a browser (can't call Claude: the key lives in the desktop app)
npx tauri dev       # the desktop app
npx tauri build     # Windows installer (NSIS)
```

CI builds the Windows installer on every push: **Actions → Build (Windows) → artifact**.

## Visual testing playground (no API key, no installer)

The playground opens with a four-stroke engine cutaway. The Animated axial turbine example exercises the same general-purpose scene commands Claude can emit for an unfamiliar mechanism; it is not a third preset. Drag to orbit, zoom, pause, select a stroke, or scrub the crank angle. A pendulum experiment lets you change length and gravity. These same offline simulations are available to the live tutor via the validated `sim` command. Both are idealized teaching models, not engineering-grade simulations. The prompt now chooses visual media by learning goal rather than filling the board with pen marks.

Use **Actions → Build (Windows) → ARS-visual-playground** to download the ZIP artifact, extract
`ARS-Visual-Lab.html`, and open it in a modern browser (Chrome or Edge recommended).
The single HTML file is standalone: no local server, network access, voice models, or Anthropic
account required. You can choose a sample lesson, edit/paste the real line protocol, play it,
pause between sentences, step through it, or render the finished boards. ZOOM and BACK are shown
as separate box tabs. Invalid commands are reported by line number and skipped; NOTE is ignored.
The board uses ARS's actual renderer (not a mockup); speech duration is simulated, not an audio test.

For developers:
```bash
npm ci
npm run build:playground    # dist-playground/ARS-Visual-Lab.html; not part of the installed app
npx playwright install chromium
npm run test:playground     # opens the portable file and exercises all sample lessons
```

## Known v0 limits / next steps

- The API key is stored in Windows Credential Manager for your Windows account. That protects it from
  the webview, screenshots and casual file access, but any program running as you can still read it.
- Cancelling a lesson (Esc) stops waiting for the answer; the request itself still finishes in the background.
- Talk hotkey: Ctrl+Alt+A. If another app already owns it, ARS starts without it (it logs a warning).
- Watching sends up to 3 screen frames with each question while the eye is on: more tokens per question.
  Turn it off with the eye button when you don't need it.
- The installer is larger (~200 MB) because the voice and speech models ship inside it.
- "Hey ARS" keeps the microphone open while enabled (Windows shows the mic icon). Turn it off in Settings.
- Quit: ✕ on the orb, or the tray icon → Quit ARS.
- Planned: drawing directly on top of your screen, saved lessons, photo-style image generation.

## Security: no file or drive access

ARS has no file, shell or dialog plugins and no filesystem code, so it cannot read or write any drive.
It also blocks file drag-and-drop, blocks webview navigation to anything but its own UI (including
`file:///D:/…`), and the webview has no network access at all: its CSP allows no hosts. Only Rust
(`ask.rs`) talks to the network, to one hard-coded URL, and the API key is never sent to the webview. Screen capture is the
primary display only. `npm run check:no-fs` enforces this in CI. Note this is a property of the app's code,
not an operating-system sandbox: for a hard guarantee, run it under a Windows account or sandbox without access to other drives.
