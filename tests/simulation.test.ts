import { describe, expect, it } from "vitest";
import { engineState, pendulumPeriod, ROD_LENGTH } from "../src/simulation-physics";
import { parseLine } from "../src/protocol";

describe("interactive teaching simulations", () => {
  it("models a complete two-revolution cycle with a fixed-length connecting rod", () => {
    const phases = [0, 180, 360, 540, 720].map(d => engineState(d));
    expect(phases.map(s => s.phase)).toEqual(["intake", "compression", "power", "exhaust", "intake"]);
    expect(phases[0].piston).toBeCloseTo(phases[2].piston);
    expect(phases[0].piston).toBeGreaterThan(phases[1].piston);
    expect(phases[1].piston).toBeCloseTo(phases[3].piston);
    for (let d = 0; d < 720; d += 5) {
      const s = engineState(d);
      expect(Math.hypot(s.x, s.piston - s.y)).toBeCloseTo(ROD_LENGTH, 10);
      expect(s.intake > 0).toBe(s.phase === "intake" && s.t > 0);
      expect(s.exhaust > 0).toBe(s.phase === "exhaust" && s.t > 0);
    }
    expect(engineState(365).ignition).toBe(true);
    expect(engineState(450).ignition).toBe(false);
  });
  it("uses the small-angle period and bounds experiment inputs", () => {
    expect(pendulumPeriod(1, 9.8)).toBeCloseTo(2.007, 2);
    expect(pendulumPeriod(2, 9.8)).toBeGreaterThan(pendulumPeriod(1, 9.8));
    expect(parseLine('DRAW {"k":"sim","preset":"pendulum","area":[25,25,950,550],"length":99,"gravity":0}')).toMatchObject({ k: "sim", preset: "pendulum", length: 3, gravity: 1.6 });
  });
  it("rejects unsupported engines, invalid phases and undersized areas", () => {
    for (const data of [{preset:"arbitrary",area:[25,25,950,550]}, {preset:"engine",phase:"unknown",area:[25,25,950,550]}, {preset:"engine",area:[25,25,100,100]}]) {
      expect(parseLine("DRAW " + JSON.stringify({k:"sim",...data}))).toBeNull();
    }
    expect(parseLine('DRAW {"k":"sim","preset":"engine","area":[25,25,950,550],"phase":"power"}')).not.toBeNull();
  });
});
