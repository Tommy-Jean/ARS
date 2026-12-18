import { ENGINE_PHASES, type EnginePhase } from "./protocol";
export const CRANK_RADIUS = 0.78;
export const ROD_LENGTH = 2.15;

/** A slider-crank mechanism; degrees span two revolutions (one four-stroke cycle). */
export function engineState(degrees: number) {
  const d = ((degrees % 720) + 720) % 720;
  const phaseIndex = Math.floor(d / 180);
  const phase = ENGINE_PHASES[phaseIndex];
  const t = (d - phaseIndex * 180) / 180;
  const theta = d * Math.PI / 180;
  const x = CRANK_RADIUS * Math.sin(theta), y = CRANK_RADIUS * Math.cos(theta);
  const piston = y + Math.sqrt(ROD_LENGTH ** 2 - x ** 2);
  // Idealized timing: zero valve overlap, with a smooth opening/closing motion.
  const lift = 0.25 * Math.sin(Math.PI * t);
  return { phase, phaseIndex, t, x, y, piston, intake: phase === "intake" ? lift : 0,
    exhaust: phase === "exhaust" ? lift : 0, ignition: phase === "power" && t < 0.11 };
}
export function phaseStart(phase: EnginePhase) { return ENGINE_PHASES.indexOf(phase) * 180; }
export function pendulumPeriod(length: number, gravity: number) { return 2 * Math.PI * Math.sqrt(length / gravity); }
