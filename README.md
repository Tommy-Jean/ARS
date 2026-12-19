# ARS

A live teacher and visual explainer. Talk to it, let it look at your screen, and it explains
out loud while it draws the idea (diagrams, animations, and boxes pointing at things on your screen).

**Status: v0.** Windows and Linux (Ubuntu 24.04+) desktop app built with Tauri 2 + TypeScript. Claude Haiku 5.5 (thinking off) is the brain;
✦ Go deeper uses Claude Sonnet 5.5. GPT models still work with an OpenAI key.
**Working on this code (human or AI agent)? Read [AGENTS.md](AGENTS.md) first**: rules, decisions and next steps.

## How it works

```
 the orb (always on top)            window 2: the 3D model          window 1: the quick picture
   click / Ctrl+Alt+A / "Hey ARS"   ┌──────────────────────────┐    ┌──────────────────────────┐
   → instant clip ("Okay, Tommy.")  │ built from ready-made    │    │ simple diagram, drawn    │
   → listens (local Moonshine)      │ parts, appears as soon   │    │ while each sentence is   │
   → starts watching the screen     │ as it arrives            │    │ spoken                   │
                                    └──────────────────────────┘    └──────────────────────────┘
 question ─> Rust: key from Credential Manager + relevant screen frames ─> Claude (streaming)
          <─ TITLE, SAY + simple DRAW (window 1) … MODEL + 3D DRAW (window 2) … SAY about the model
             SAY   → local Pocket TTS voice (Jean or Michael), streamed: it starts talking while the sentence is still being made
             DRAW  → queued with its sentence, drawn across exactly the time that sentence takes
             MODEL → window 2 opens at once; its 3D drawing doesn't wait for the voice
```

- **Rich visuals**: auto-laid-out diagrams (dagre), 2,500 line icons (Lucide), typeset formulas incl. chemistry
  (MathJax via tex2svg-webworker), function plots (math.js sandbox), bar charts, live 3D models (three.js)
  and detailed illustrations the model draws as SVG (sanitised). Drawn with the pen.
- **3D parts library** (`src/parts3d.ts`): gear, piston, conrod, crankshaft, valve, propeller, fan, turbine, wing, wheel,
  bolt, nozzle, tank, battery, motor, magnet, lens, coil, pipe. The model writes `{"type":"part","name":"fan","move":"spin"}`
  instead of hundreds of coordinates: faster to generate, better looking. Parts spin, pump or swing; labels follow them.
- **AI-authored animated scenes**: generic 3D lofted meshes, swept curves, custom colors, radial repetition, nested moving groups, keyframes, illustrative path particles, and local play/pause/speed controls. The model describes these as validated JSON; no executable model output or external assets. Motion is schematic unless a physics preset is used.
- **Follow-ups keep the drawings**: KEEP adds to the boards on screen, TITLE (new subject) wipes them.
- **Personality**: editable in Settings.
- **Sub-concepts get their own window**: ZOOM opens explanation box 2 or 3, BACK returns to the overview.
- **Memory**: the conversation is kept across restarts (↺ starts a new topic); facts you ask ARS to remember are
  kept as notes (Settings shows and forgets them).
- **Speed first**: an instant pre-made clip in ARS's own voice plays the moment you finish asking; Haiku answers with
  thinking off and a prompt half the old size. Haiku writes far faster than ARS speaks, so it finishes the spoken
  explanation and simple diagram in a second or two, then builds the 3D model for window 2 while the voice is still talking.
- **Speed timer**: every answer shows, in the boards' diagnostics, when the clip played, the API's first text, first SAY,
  when the voice started, window 1's first drawing, when the 3D model arrived, when the answer was complete and when
  the voice finished. Settings → **Speed log** shows and copies the last 30 answers' timings.
- **Context**: ARS remembers what it drew. Older answers are kept as "DREW 3D model: Fan, Turbine…" lines, and every
  question says what's in window 1 and window 2 right now, so "make the fan red" works.
- **Web pages**: OPEN <url> opens a page in your default browser. If you asked for a site it opens at once;
  otherwise ARS shows an "Open site ↗" button.
- **Shared folders (read-only)**: add folders in Settings with your system's folder picker. ARS can then LIST and READ
  text files inside them (never anywhere else, never writing, never files that look like passwords or keys).
- **Voice**: Pocket TTS (Kyutai) on your PC, run natively in Rust on the CPU, voices Jean and Michael; Kokoro-82M (George, Fable, Emma, Heart) is the other choice in Settings and the fallback. Continues with captions if the natural voice is temporarily unavailable.
  Credits: Pocket TTS by Kyutai (CC BY 4.0), ONNX export by KevinAHM (Apache 2.0); voice samples from kyutai/tts-voices (Jean: EARS dataset, CC BY-NC 4.0, non-commercial; Michael: VCTK, CC BY 4.0).
- **Ears**: Moonshine on your PC, with a voice-activity detector. "Hey ARS" is matched on short local
  transcripts; audio never leaves the PC. Say "Hey ARS, what is…" in one breath, or pause after "Hey ARS".
- **Screen**: 1 frame/s while watching, in memory only; up to 3 recent frames go with a screen-dependent question only.
  ARS blanks out its own windows in those frames, but stays visible to OBS, Discord, NVIDIA and screen shares.
- Code: `src/main.ts` (orb window), `src/orb.ts` (pixel orb), `src/speaker.ts` + `src-tauri/src/tts.rs` (voice),
  `src/mic.ts`, `src/vad.ts`, `src/wake.ts`, `src/asr.worker.ts` (ears), `src/choreo.ts` (speech ↔ drawing sync),
  `src/board.ts` (pen), `src/scene3d.ts` (3D), `src/svgclean.ts`, `src/boxes.ts`, `src/memory.ts`, `src/protocol.ts`,
  `src/prompt.ts`, `src/session.ts`, `src/parts3d.ts`, `src/describe.ts`. Rust: `lib.rs`, `ask.rs`, `sse.rs`, `watch.rs`,
  `secret.rs`, `tts.rs`, `folders.rs` (read-only shared folders), `browser.rs` (default browser).

## Run it

Needs Node 20+, Rust, and a Claude API key (entered in the app's ⚙ Settings; an OpenAI key is optional, for GPT models).

```bash
npm install
npm run models      # once: downloads the voice + speech models into public/ (~190 MB)
npm test            # unit tests
npm run test:voice  # loads the real models: Kokoro speaks, Moonshine transcribes
npx tauri dev       # the desktop app
npx tauri build     # Windows installer (NSIS)
```

CI builds both: **Actions → Build (Windows + Linux)** → `ARS-windows-installer` (Windows) or `ARS-linux`
(a `.deb` for Ubuntu 24.04+: `sudo apt install ./ARS_*.deb`; or the AppImage). On Linux your key is saved in the desktop
keyring. On Ubuntu's default Wayland session the Ctrl+Alt+A hotkey and screen watching are limited; click the orb or
say "Hey ARS". No standalone web build is produced unless explicitly requested. Enter API keys only in ARS Settings, never in a chat. A Claude key saved by an earlier ARS version is picked up again automatically (same Credential Manager entry).

## Visual testing playground (no API key, no installer)

The playground opens with a four-stroke engine cutaway. The Animated axial turbine example exercises the same general-purpose scene commands the model can emit for an unfamiliar mechanism; it is not a third preset. Drag to orbit, zoom, pause, select a stroke, or scrub the crank angle. A pendulum experiment lets you change length and gravity. These same offline simulations are available to the live tutor via the validated `sim` command. Both are idealized teaching models, not engineering-grade simulations. The prompt now chooses visual media by learning goal rather than filling the board with pen marks.

The playground source remains available for explicitly requested offline visual testing. It is not built or uploaded in the standard Windows workflow.

## Known v0 limits / next steps

- The API key is stored in Windows Credential Manager for your Windows account. That protects it from
  the webview, screenshots and casual file access, but any program running as you can still read it.
- Cancelling a lesson (Esc) stops waiting for the answer; the request itself still finishes in the background.
- Talk hotkey: Ctrl+Alt+A. If another app already owns it, ARS starts without it (it logs a warning).
- Screen-dependent questions may send up to 3 recent screen frames while the eye is on; unrelated questions omit them.
  Turn it off with the eye button when you don't need it.
- The installer is larger (~200 MB) because the voice and speech models ship inside it.
- "Hey ARS" keeps the microphone open while enabled (Windows shows the mic icon). Turn it off in Settings.
- Quit: ✕ on the orb, the tray icon → Quit ARS, or Ctrl+Alt+Q.
- Temporary click-through circles and arrows on the primary display are available for screen-dependent questions. Planned: saved lessons and photo-style image generation.

## Security

- **Files**: ARS never writes, renames or deletes files. It reads only inside the folders you share in Settings
  (added only through the system folder picker, so nothing can add one behind your back), with every path resolved
  and checked, files over 200 KB cut short, and anything that looks like a password or key refused. The list of shared
  folders is kept in Windows Credential Manager or the Linux keyring, out of the webview's reach. With no folder shared, ARS can't see any file.
- **Programs**: the only program ARS can start is your default browser (explorer.exe on Windows, xdg-open on Linux)
  with one checked http(s) address. No shell.
- **Network**: the webview has no network access (its CSP allows no hosts). Only Rust (`ask.rs`) goes online, to two
  hard-coded URLs (Claude and OpenAI), and the keys never reach the webview.
- It blocks file drag-and-drop and webview navigation to anything but its own UI. Screen capture is the primary display only.
- `npm run check:no-fs` enforces all of this in CI. This is a property of the app's code, not an operating-system
  sandbox.
