/** Parametric lily tepal surface P(u,v) + edge-biased sampler (v3 polish). */

import type { Rand } from '../core/prng';

export interface TepalShape {
  /** Arc length of the midrib. */
  len: number;
  /** Max half-width across the blade. */
  wMax: number;
  /** Initial angle of the midrib from vertical (rad). */
  theta0: number;
  /** Reflex recurve added as alpha * u^1.55 (rad). */
  alpha: number;
  /** Midrib cupping amplitude (funnel throat depth, dips toward the axis). */
  cup: number;
  /** Margin ruffling amplitude. */
  ruffle: number;
  /** Margin ruffle phase (rad) — per-tepal variety. */
  phase: number;
}

/**
 * Per-u midrib table, stride 8:
 * [mx, my, sinPhi, cosPhi, nx, ny, W, 0]
 * mx/my: midrib position in the (radial, vertical) arch plane.
 * (sinPhi, cosPhi): unit tangent; (nx, ny): unit normal (upper face).
 * W(u): half-width envelope.
 */
export interface TepalTable {
  n: number;
  wMax: number;
  cup: number;
  ruffle: number;
  phase: number;
  d: Float32Array;
}

export function buildTepalTable(s: TepalShape, n = 48): TepalTable {
  const d = new Float32Array((n + 1) * 8);
  const ds = s.len / n;
  let x = 0, y = 0;
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    // Deep funnel throat then graceful 3D recurve: theta(u) = 0.22 + 1.48 u^1.55.
    const phi = s.theta0 + s.alpha * Math.pow(u, 1.55);
    // Plump lanceolate belly with a smooth taper to a crisp tip: sin(pi u^0.78)^0.82.
    const W = s.wMax * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.78)), 0.82);
    const o = i * 8;
    d[o] = x; d[o + 1] = y;
    d[o + 2] = Math.sin(phi); d[o + 3] = Math.cos(phi);
    d[o + 4] = Math.cos(phi); d[o + 5] = -Math.sin(phi);
    d[o + 6] = W;
    if (i < n) {
      const um = (i + 0.5) / n;
      const phim = s.theta0 + s.alpha * Math.pow(um, 1.55);
      x += ds * Math.sin(phim);
      y += ds * Math.cos(phim);
    }
  }
  return { n, wMax: s.wMax, cup: s.cup, ruffle: s.ruffle, phase: s.phase, d };
}

/** Frame + width at arbitrary u (linear interpolation of the table). */
function tableAt(tab: TepalTable, u: number, out: Float32Array): void {
  const n = tab.n;
  const f = u <= 0 ? 0 : u >= 1 ? n - 1e-6 : u * n;
  const i = f | 0;
  const t = f - i;
  const a = i * 8, b = a + 8;
  const d = tab.d;
  out[0] = d[a] + (d[b] - d[a]) * t;        // mx
  out[1] = d[a + 1] + (d[b + 1] - d[a + 1]) * t; // my
  out[2] = d[a + 2] + (d[b + 2] - d[a + 2]) * t; // tx
  out[3] = d[a + 3] + (d[b + 3] - d[a + 3]) * t; // ty
  out[4] = d[a + 4] + (d[b + 4] - d[a + 4]) * t; // nx
  out[5] = d[a + 5] + (d[b + 5] - d[a + 5]) * t; // ny
  out[6] = d[a + 6] + (d[b + 6] - d[a + 6]) * t; // W
}

const frame = new Float32Array(7);

/**
 * Tepal point in the tepal-local arch frame.
 * out[o..o+2] = (radial, height, tangentialWidth).
 * out[o+3..o+5] = analytic surface normal in the same frame.
 * out[o+6] = half-width W(u) (for edge-distance logic).
 */
export function tepalPoint(tab: TepalTable, u: number, v: number, out: Float32Array, o: number): void {
  tableAt(tab, u, frame);
  // Gentle organic margin ruffle + funnel cupping (v3):
  // h(u, v) = -0.065 (1 - v^2) sin(pi u) + 0.018 |v|^2.2 sin(4.5 pi u + phi)
  const cupDip = tab.cup * (1 - v * v) * Math.sin(Math.PI * u);
  const ruf = tab.ruffle * Math.pow(Math.abs(v), 2.2) * Math.sin(4.5 * Math.PI * u + tab.phase);
  const alongN = ruf - cupDip;
  out[o] = frame[0] + frame[4] * alongN;
  out[o + 1] = frame[1] + frame[5] * alongN;
  out[o + 2] = v * frame[6];
  // Analytic-ish normal: in-plane normal tilted by the cupping slope d(h)/dv.
  const tilt = tab.cup * v * 1.6 * Math.sin(Math.PI * u);
  const nl = Math.hypot(frame[4], frame[5], tilt) || 1;
  out[o + 3] = frame[4] / nl;
  out[o + 4] = frame[5] / nl;
  out[o + 5] = tilt / nl;
  out[o + 6] = frame[6];
}

/**
 * Edge-biased (u, v) sampler: 78% area-uniform (rejection-weighted by W(u)),
 * 22% margin-concentrated via |v| = 1 - xi^2.5 — naturally doubles splat
 * density along the luminous contour.
 */
export function sampleTepalUV(tab: TepalTable, rand: Rand, out: Float32Array): void {
  let u = rand();
  for (let k = 0; k < 8; k++) {
    const c = rand();
    tableAt(tab, c, frame);
    if (rand() < frame[6] / tab.wMax) { u = c; break; }
    u = c;
  }
  let v: number;
  if (rand() < 0.22) {
    v = 1 - Math.pow(rand(), 2.5);
    v = rand() < 0.5 ? -v : v;
  } else {
    v = rand() * 2 - 1;
  }
  out[0] = u; out[1] = v;
}

/** Area/width envelope at u (exposed for fuzz placement). */
export function tepalWidth(tab: TepalTable, u: number): number {
  tableAt(tab, u, frame);
  return frame[6];
}

/** Midrib curve point at u in the arch frame (for stamen/organ anchoring). */
export function tepalMidrib(tab: TepalTable, u: number, out: Float32Array): void {
  tableAt(tab, u, frame);
  out[0] = frame[0]; out[1] = frame[1]; out[2] = 0;
}
