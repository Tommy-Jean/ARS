# ARS

A live teacher and visual explainer. Talk to it, let it look at your screen, and it explains
out loud while it draws the idea (diagrams, animations, and boxes pointing at things on your screen).

**Status: v0.** Windows desktop app built with Tauri 2 + TypeScript. Claude is the brain.

## How it works

```
 overlay bar (always on top)          board window (always on top)
 ┌ ◉ ARS [ask…] 🎤 👁 ✦ ⚙ ✕ ┐          ┌ title ··· ✦ Go deeper ✕ ┐
 └ caption of what it's saying ┘        │  live pen drawing        │
                                        └──────────────────────────┘
 🎤 → starts watching the screen (1 frame/s, in memory) + speech recognition
 question ─> Rust: key from Credential Manager + recent frames ─> Claude (streaming)
          <─ TITLE / SAY / DRAW lines, one per line, as they're generated
             SAY  → spoken immediately, sentence by sentence
             DRAW → drawn stroke by stroke on the board
 ✦ Go deeper → same conversation, Sonnet 5.5 with thinking, keeps drawing
```

- Fast first answer: Claude Haiku 5.5 with thinking off and low effort; the first stroke usually lands
  in about a second. The board shows the measured time to first stroke.
- `src/main.ts` (bar), `src/board.ts` (live drawing), `src/protocol.ts` (the TITLE/SAY/DRAW line protocol,
  untrusted input clamped and drawn on a canvas, no HTML or SVG from the model), `src/prompt.ts` (system prompts,
  fast vs deep requests), `src/session.ts` (stream to commands), `src/draw.ts` (pen geometry).
- `src-tauri/src/ask.rs` + `sse.rs`: the only network code; streams from one hard-coded URL.
  `watch.rs`: rolling buffer of screen frames and which ones go with a question (up to 3 from the last 8 s,
  so it can follow a video). `secret.rs`: the API key in Windows Credential Manager.
- ARS's windows are excluded from screen capture, so it never sees itself.

## Run it

Needs Node 20+, Rust, and an Anthropic API key (entered in the app's ⚙ Settings).

```bash
npm install
npm test            # unit tests
npm run dev         # UI only, in a browser (can't call Claude: the key lives in the desktop app)
npx tauri dev       # the desktop app
npx tauri build     # Windows installer (NSIS)
```

CI builds the Windows installer on every push: **Actions → Build (Windows) → artifact**.

## Known v0 limits / next steps

- The API key is stored in Windows Credential Manager for your Windows account. That protects it from
  the webview, screenshots and casual file access, but any program running as you can still read it.
- Cancelling a lesson (Esc) stops waiting for the answer; the request itself still finishes in the background.
- Talk hotkey: Ctrl+Alt+A. If another app already owns it, ARS starts without it (it logs a warning).
- Watching sends up to 3 screen frames with each question while the eye is on: more tokens per question.
  Turn it off with the eye button when you don't need it.
- Speech recognition uses the webview's engine, which may not work in every WebView2 setup
  (typing always works). Plan: local Whisper/Parakeet for STT, a better TTS voice.
- Not yet tested on a real Windows machine. The Rust side is verified by CI only.
- Planned: drawing directly on top of your screen, memory, saved lessons.

## Security: no file or drive access

ARS has no file, shell or dialog plugins and no filesystem code, so it cannot read or write any drive.
It also blocks file drag-and-drop, blocks webview navigation to anything but its own UI (including
`file:///D:/…`), and the webview has no network access at all: its CSP allows no hosts. Only Rust
(`ask.rs`) talks to the network, to one hard-coded URL, and the API key is never sent to the webview. Screen capture is the
primary display only. `npm run check:no-fs` enforces this in CI. Note this is a property of the app's code,
not an operating-system sandbox: for a hard guarantee, run it under a Windows account or sandbox without access to other drives.
