// ARS's face: a pixel-art sphere of glowing particles with orbiting rings and HUD arcs,
// drawn live on a tiny canvas and scaled up with crisp pixels. Original design.

export type OrbMode = "idle" | "listening" | "thinking" | "speaking" | "error" | "loading";

const N = 64; // grid size in "pixels"
// Dark to bright: ember, rust, orange, amber, cream.
const PALETTE: [number, number, number][] = [
  [42, 12, 2], [74, 24, 4], [112, 38, 6], [156, 56, 8], [201, 84, 11],
  [240, 120, 22], [255, 160, 58], [255, 200, 128], [255, 238, 210],
];
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

type P3 = [number, number, number];

function fibonacciSphere(n: number): P3[] {
  const pts: P3[] = [];
  const g = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    pts.push([Math.cos(g * i) * r, y, Math.sin(g * i) * r]);
  }
  return pts;
}

export class Orb {
  mode: OrbMode = "loading";
  /** 0..1 loudness (speech or mic), drives the core. */
  level: () => number = () => 0;

  private ctx: CanvasRenderingContext2D;
  private img: ImageData;
  private heat = new Float32Array(N * N);
  private sphere = fibonacciSphere(560);
  private rings = [0, 1, 2].map((i) =>
    Array.from({ length: 140 }, (_, k) => (k / 140) * Math.PI * 2 + i * 0.7),
  );
  private sparks = Array.from({ length: 40 }, () => [Math.random() * Math.PI * 2, 0.9 + Math.random() * 0.55, Math.random()]);
  /** Freeze the animation (the memory probe uses it to see whether repainting is what grows). */
  paused = false;
  private t = 0;
  private spin = 0;
  private glow = 0;
  private last = performance.now();

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = N;
    canvas.height = N;
    this.ctx = canvas.getContext("2d")!;
    this.img = this.ctx.createImageData(N, N);
    // 30 frames a second while it listens, thinks or talks; 10 when idle. Every repaint costs
    // CPU (and, on Tommy's Ubuntu laptop, possibly memory): the fan got louder the longer ARS ran.
    let drawn = 0;
    const loop = (now: number) => {
      const every = this.mode === "idle" || this.mode === "error" ? 100 : 32;
      if (!this.paused && now - drawn >= every) { drawn = now; this.frame(now); }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  private plot(x: number, y: number, v: number): void {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= N || yi >= N) return;
    this.heat[yi * N + xi] += v;
  }

  private frame(now: number): void {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.t += dt;
    const m = this.mode;
    const speed = { idle: 0.35, listening: 0.7, thinking: 2.6, speaking: 0.8, error: 0.15, loading: 1.2 }[m];
    this.spin += dt * speed;
    const lvl = this.level();
    const target = m === "speaking" || m === "listening" ? lvl : m === "thinking" ? 0.45 + 0.25 * Math.sin(this.t * 9) : 0.15;
    this.glow += (target - this.glow) * Math.min(1, dt * 12);

    const heat = this.heat;
    for (let i = 0; i < heat.length; i++) heat[i] *= m === "thinking" ? 0.55 : 0.35; // short trails
    const c = N / 2;
    const R = 17 + (m === "listening" ? 1.5 * Math.sin(this.t * 6) : 0) + this.glow * 2.5;
    const dim = m === "loading" ? 0.55 : m === "error" ? 0.7 : 1;

    // Particle shell, rotating and tilted, brighter facing us.
    const tilt = 0.45;
    const cs = Math.cos(this.spin), sn = Math.sin(this.spin), ct = Math.cos(tilt), st = Math.sin(tilt);
    for (const [x0, y0, z0] of this.sphere) {
      const x1 = x0 * cs + z0 * sn;
      const z1 = -x0 * sn + z0 * cs;
      const y2 = y0 * ct - z1 * st;
      const z2 = y0 * st + z1 * ct;
      const jitter = m === "thinking" ? (Math.random() - 0.5) * 0.9 : 0;
      this.plot(c + x1 * R + jitter, c + y2 * R + jitter, (0.35 + 0.65 * (z2 + 1) / 2) * 0.55 * dim);
    }

    // Orbit rings at different tilts and speeds.
    this.rings.forEach((ring, i) => {
      const rr = R + 5 + i * 3.2;
      const a = this.spin * (i % 2 ? -1.4 : 1.1) + i;
      const rt = 1.15 + i * 0.35;
      for (const th of ring) {
        const x = Math.cos(th + a) * rr;
        const y = Math.sin(th + a) * rr * Math.cos(rt);
        const front = Math.sin(th + a) > 0 ? 1 : 0.45;
        this.plot(c + x, c + y * 0.92 + i * 0.4, 0.42 * front * dim);
      }
    });

    // HUD arcs: broken segments around the edge, slowly turning the other way.
    for (let k = 0; k < 220; k++) {
      const th = (k / 220) * Math.PI * 2 - this.spin * 0.3;
      const seg = Math.floor(((k + this.t * 6) / 11) % 6);
      if (seg === 1 || seg === 4) continue;
      this.plot(c + Math.cos(th) * 29.5, c + Math.sin(th) * 29.5, 0.32 * dim);
    }

    // Sparks drifting around the sphere.
    for (const s of this.sparks) {
      s[0] += dt * (0.4 + s[2]) * (m === "thinking" ? 3 : 1);
      const r = (R + 2) * s[1];
      if (Math.random() < 0.85) this.plot(c + Math.cos(s[0]) * r, c + Math.sin(s[0] * 1.3) * r * 0.8, 0.8 * s[2] * dim);
    }

    // Core: a hot center that swells with the voice.
    const core = 2.5 + this.glow * 5.5;
    for (let y = -8; y <= 8; y++)
      for (let x = -8; x <= 8; x++) {
        const d = Math.hypot(x, y);
        if (d < core + 2) this.plot(c + x, c + y, Math.max(0, 1 - d / (core + 2)) * (1.4 + this.glow) * dim);
      }

    // Heat to palette with ordered dithering: that's what makes it look pixel-art.
    const data = this.img.data;
    const red = m === "error";
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const v = heat[y * N + x];
        const o = (y * N + x) * 4;
        const level = v * 5 + BAYER[(y & 3) * 4 + (x & 3)] - 0.5;
        if (v < 0.03 || level < 0.35) {
          data[o + 3] = 0;
          continue;
        }
        const idx = Math.min(PALETTE.length - 1, Math.floor(level));
        const [r, g, b] = PALETTE[idx];
        data[o] = r;
        data[o + 1] = red ? g * 0.4 : g;
        data[o + 2] = red ? b * 0.3 : b;
        data[o + 3] = 255;
      }
    this.ctx.putImageData(this.img, 0, 0);
  }
}
