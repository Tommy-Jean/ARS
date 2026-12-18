// This adapter is bundled ONLY into the standalone playground, never the Windows app.
import css from "../src/board.css?inline";
import { boardBusy, play, receiveAudit, resetBoard, setStatus } from "../src/board";
import { parseLine, type DrawCmd } from "../src/protocol";
import { isDraw } from "./lesson";

const style = document.createElement("style");
style.textContent = css + "\n#close,#deeper { display:none !important; } header { cursor:default; }";
document.head.append(style);
const send = (msg: object) => parent.postMessage({ source: "ars-board", ...msg }, "*");
window.addEventListener("message", async (event) => {
  if (event.source !== parent || event.data?.source !== "ars-playground") return;
  const { id, type, title, lines, ms } = event.data;
  if (typeof id !== "number") return;
  try {
    if (type === "reset") resetBoard(typeof title === "string" ? title.slice(0, 120) : "ARS");
    else if(type==="diagnostics") receiveAudit(typeof event.data.text==="string"?event.data.text.slice(0,2000):"");
    else if (type === "draw") {
      if (!Array.isArray(lines) || typeof ms !== "number" || !Number.isFinite(ms)) throw new Error("Invalid batch");
      // Validate each command in the isolated frame as well as the editor.
      const commands = lines.map(line => typeof line === "string" ? parseLine(line) : null);
      if (commands.some(cmd => !cmd || !isDraw(cmd))) throw new Error("Invalid drawing command");
      const draws = commands.filter((cmd): cmd is DrawCmd => cmd !== null && isDraw(cmd));
      setStatus("drawing", "live");
      play(draws, Math.max(0, Math.min(20000, ms)));
      const start = performance.now();
      while (boardBusy()) {
        if (performance.now() - start > 20000) throw new Error("Drawing timed out");
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      setStatus("ready", "done");
    } else throw new Error("Unknown board request");
    send({ type: "result", id });
  } catch (error) {
    setStatus("draw error", "error");
    send({ type: "result", id, error: String(error) });
  }
});
resetBoard("ARS");
send({ type: "ready" });
