/** Procedural Stargazer pigmentation (spec 5.3), evaluated in the worker and baked per-splat. */

import { hash2, type Rand } from '../core/prng';
import { lerp, smoothstep } from '../core/math';

// Frozen Stargazer palette (spec section 2.2).
const CHART_R = 200 / 255, CHART_G = 234 / 255, CHART_B = 50 / 255;   // #c8ea32
const CRIMS_R = 166 / 255, CRIMS_G = 9 / 255, CRIMS_B = 70 / 255;    // #a60946
const MAG_R = 232 / 255, MAG_G = 30 / 255, MAG_B = 114 / 255;        // #e81e72
const SPOT_R = 22 / 255, SPOT_G = 2 / 255, SPOT_B = 10 / 255;        // #16020a
const FROST_R = 1.0, FROST_G = 240 / 255, FROST_B = 247 / 255;       // #fff0f7

export interface PigmentOpts {
  /** 0 = turgid primary, 1 = fully wilted (dusky mauve, dim, less frost). */
  wilt: number;
  /** 0 = full magenta blade, 1 = lime-dominant bud scale. */
  greenShift: number;
  /** Multiplier on the frosted rim (bud/wilted get less). */
  frostDamp: number;
}

/** out[0..3] = rgba, out[4] = splat size boost. */
export function sampleTepalColor(rand: Rand, u: number, v: number, opts: PigmentOpts, out: Float32Array): void {
  const av = Math.abs(v);
  // Blade: rich crimson base -> luminous magenta-pink toward tips/edges.
  const t = lerp(0.28, 1.0, smoothstep(0.0, 1.0, u * 0.8 + av * 0.2));
  let r = lerp(CRIMS_R, MAG_R, t);
  let g = lerp(CRIMS_G, MAG_G, t);
  let b = lerp(CRIMS_B, MAG_B, t);

  // Throat / midrib: chartreuse radiating from the petal base along the central vein.
  const rib = Math.exp(-((v / 0.26) * (v / 0.26))) * Math.pow(1 - u, 1.45);
  const km = Math.max(rib * 0.95, (0.42 - Math.min(u, 0.42)) / 0.42 * 0.8 * Math.exp(-(v * v) * 3.0));
  r = lerp(r, CHART_R, km); g = lerp(g, CHART_G, km); b = lerp(b, CHART_B, km);

  // Papillae spots: 2D jittered cell distance on (14u, 9v), gated to the inner-mid zone.
  let boost = 0;
  if (u >= 0.12 && u <= 0.66 && av < 0.72) {
    const su = 14 * u, sv = 9 * v;
    const ci = Math.floor(su), cj = Math.floor(sv);
    let minD2 = 1e9, cellR = 0.2;
    for (let a = -1; a <= 1; a++) {
      for (let b2 = -1; b2 <= 1; b2++) {
        const i = ci + a, j = cj + b2;
        const h1 = hash2(i, j);
        const h2 = hash2(i * 31 + 7, j * 17 + 3);
        const dx = su - (i + h1), dy = sv - (j + h2);
        const d2 = dx * dx + dy * dy;
        if (d2 < minD2) { minD2 = d2; cellR = 0.26 + 0.22 * hash2(i + 101, j - 57); }
      }
    }
    if (minD2 < cellR * cellR) {
      const s = Math.min(1, smoothstep(cellR, cellR * 0.55, Math.sqrt(minD2)) * 1.6);
      r = lerp(r, SPOT_R, s); g = lerp(g, SPOT_G, s); b = lerp(b, SPOT_B, s);
      boost += 0.7 * s;
    }
  }

  // Frosted rim: pale rose-white along outer margins and tips.
  let fr = Math.max(smoothstep(0.84, 1.0, av), smoothstep(0.90, 1.0, u)) * opts.frostDamp;
  fr *= 1 - opts.wilt * 0.6;
  if (fr > 0) {
    r = lerp(r, FROST_R, fr * 0.50); g = lerp(g, FROST_G, fr * 0.50); b = lerp(b, FROST_B, fr * 0.50);
    boost += fr * 0.24;
  }

  // Bud scale: chartreuse-dominant blush.
  if (opts.greenShift > 0) {
    const gs = Math.min(0.9, opts.greenShift * (0.55 + 0.3 * u));
    r = lerp(r, 0.40, gs); g = lerp(g, 0.80, gs); b = lerp(b, 0.24, gs);
  }

  // Wilt: dusky mauve-brown, dim.
  if (opts.wilt > 0) {
    const w = opts.wilt;
    r = lerp(r, r * 0.42, w); g = lerp(g, g * 0.20, w); b = lerp(b, b * 0.36, w);
    boost *= 1 - w * 0.5;
  }

  // Organic per-splat variation.
  const j = 0.92 + rand() * 0.16;
  let alpha = lerp(0.96, 0.80, smoothstep(0.62, 1.0, av)) - opts.wilt * 0.08;
  if (fr > 0.5) alpha = Math.min(alpha, 0.86);

  out[0] = r * j; out[1] = g * j; out[2] = b * j; out[3] = alpha;
  out[4] = boost;
}

/** Lanceolate leaf blade: deep green gradient, lime midrib, subtle pale rim. */
export function sampleLeafColor(rand: Rand, u: number, v: number, out: Float32Array): void {
  const av = Math.abs(v);
  let r = lerp(0.038, 0.175, u), g = lerp(0.130, 0.375, u), b = lerp(0.055, 0.150, u);
  const rib = Math.exp(-((v / 0.12) * (v / 0.12))) * Math.pow(1 - u, 1.3);
  r = lerp(r, 0.30, rib * 0.45); g = lerp(g, 0.58, rib * 0.50); b = lerp(b, 0.10, rib * 0.45);
  const fr = smoothstep(0.86, 1.0, av) * 0.30;
  r = lerp(r, 0.52, fr); g = lerp(g, 0.68, fr); b = lerp(b, 0.42, fr);
  // occasional dark streaks along the blade
  if (rand() < 0.05) { const s = 0.4 + rand() * 0.25; r *= s; g *= s; b *= s; }
  const j = 0.9 + rand() * 0.2;
  out[0] = r * j; out[1] = g * j; out[2] = b * j;
  out[3] = lerp(0.96, 0.82, smoothstep(0.62, 1.0, av));
  out[4] = fr * 0.35 + rib * 0.06;
}

/** Stem epidermis: deep green with chartreuse streaks. */
export function sampleStemColor(rand: Rand, t: number, out: Float32Array): void {
  let r = lerp(0.05, 0.14, t), g = lerp(0.17, 0.38, t), b = lerp(0.07, 0.13, t);
  if (rand() < 0.12) { r = lerp(r, 0.5, 0.32); g = lerp(g, 0.85, 0.32); b = lerp(b, 0.16, 0.32); }
  const j = 0.88 + rand() * 0.24;
  out[0] = r * j; out[1] = g * j; out[2] = b * j;
  out[3] = 0.95; out[4] = 0;
}
