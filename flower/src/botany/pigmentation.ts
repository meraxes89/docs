/** Procedural Stargazer pigmentation (v2 high-contrast calibration), baked per-splat in the worker. */

import { hash2, type Rand } from '../core/prng';
import { lerp, smoothstep } from '../core/math';

// Frozen v2 Stargazer palette.
const CHART_R = 184 / 255, CHART_G = 240 / 255, CHART_B = 40 / 255;   // #b8f028 throat star
const CRIMS_R = 143 / 255, CRIMS_G = 0 / 255, CRIMS_B = 56 / 255;     // #8f0038 inner-mid blade
const MAG_R = 242 / 255, MAG_G = 24 / 255, MAG_B = 112 / 255;         // #f21870 outer blade
const SPOT_R = 18 / 255, SPOT_G = 0 / 255, SPOT_B = 8 / 255;          // #120008 papillae
const FROST_R = 1.0, FROST_G = 242 / 255, FROST_B = 249 / 255;        // #fff2f9 contour
const LEAF_TIP_R = 92 / 255, LEAF_TIP_G = 22 / 255, LEAF_TIP_B = 42 / 255; // #5c162a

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
  // Saturated ruby-magenta blade: deep velvet crimson inner-mid -> electric magenta-pink outer.
  const t = lerp(0.22, 1.0, smoothstep(0.0, 1.0, u * 0.82 + av * 0.18));
  let r = lerp(CRIMS_R, MAG_R, t);
  let g = lerp(CRIMS_G, MAG_G, t);
  let b = lerp(CRIMS_B, MAG_B, t);

  // Throat & midrib star: sharp glowing chartreuse-lime concentrated at the petal base vein.
  const rib = Math.exp(-((v / 0.13) * (v / 0.13))) * Math.pow(1 - u, 1.5);
  const km = Math.min(1, rib * 1.45);
  r = lerp(r, CHART_R, km); g = lerp(g, CHART_G, km); b = lerp(b, CHART_B, km);

  // Crisp papillae speckles: high-frequency jittered 2D cell noise on (18u, 11v),
  // gated to u in [0.12, 0.68], |v| < 0.72; snap to near-black burgundy inside the radius.
  let boost = 0;
  if (u >= 0.12 && u <= 0.68 && av < 0.72) {
    const su = 18 * u, sv = 11 * v;
    const ci = Math.floor(su), cj = Math.floor(sv);
    let minD2 = 1e9, cellR = 0.2;
    for (let a = -1; a <= 1; a++) {
      for (let b2 = -1; b2 <= 1; b2++) {
        const i = ci + a, j = cj + b2;
        const h1 = hash2(i, j);
        const h2 = hash2(i * 31 + 7, j * 17 + 3);
        const dx = su - (i + h1), dy = sv - (j + h2);
        const d2 = dx * dx + dy * dy;
        if (d2 < minD2) { minD2 = d2; cellR = 0.26 + 0.16 * hash2(i + 101, j - 57); }
      }
    }
    if (minD2 < cellR * cellR) {
      const s = Math.min(1, smoothstep(cellR, cellR * 0.6, Math.sqrt(minD2)) * 1.7);
      r = lerp(r, SPOT_R, s); g = lerp(g, SPOT_G, s); b = lerp(b, SPOT_B, s);
      boost += 0.75 * s;
    }
  }

  // Frosted white contour: crisp luminous rose-white along margins and tip.
  let fr = Math.max(smoothstep(0.82, 1.0, av), smoothstep(0.88, 1.0, u)) * opts.frostDamp;
  fr *= 1 - opts.wilt * 0.6;
  if (fr > 0) {
    r = lerp(r, FROST_R, fr * 0.85); g = lerp(g, FROST_G, fr * 0.85); b = lerp(b, FROST_B, fr * 0.85);
    boost += fr * 0.15;
  }

  // Bud scale: chartreuse-dominant blush.
  if (opts.greenShift > 0) {
    const gs = Math.min(0.9, opts.greenShift * (0.55 + 0.3 * u));
    r = lerp(r, 0.40, gs); g = lerp(g, 0.80, gs); b = lerp(b, 0.24, gs);
  }

  // Wilt: dusky mauve-brown, dim.
  if (opts.wilt > 0) {
    const w = opts.wilt;
    r = lerp(r, r * 0.56, w); g = lerp(g, g * 0.26, w); b = lerp(b, b * 0.48, w);
    boost *= 1 - w * 0.5;
  }

  // Organic per-splat variation.
  const j = 0.92 + rand() * 0.16;
  let alpha = lerp(0.97, 0.82, smoothstep(0.62, 1.0, av)) - opts.wilt * 0.08;
  if (fr > 0.5) alpha = Math.min(alpha, 0.88);

  out[0] = r * j; out[1] = g * j; out[2] = b * j; out[3] = alpha;
  out[4] = boost;
}

/** Lanceolate leaf blade: moody dark forest-olive with faint crimson-tinted tips. */
export function sampleLeafColor(rand: Rand, u: number, v: number, out: Float32Array): void {
  const av = Math.abs(v);
  // #0e1f08 -> #2b4a16 deep shadowed forest-olive.
  let r = lerp(0.055, 0.169, u), g = lerp(0.122, 0.290, u), b = lerp(0.031, 0.086, u);
  const rib = Math.exp(-((v / 0.12) * (v / 0.12))) * Math.pow(1 - u, 1.3);
  r = lerp(r, 0.24, rib * 0.4); g = lerp(g, 0.46, rib * 0.45); b = lerp(b, 0.08, rib * 0.4);
  // Faint crimson-tinted leaf tips (#5c162a) grounding the foliage.
  const tip = smoothstep(0.78, 1.0, u) * 0.45;
  r = lerp(r, LEAF_TIP_R, tip); g = lerp(g, LEAF_TIP_G, tip); b = lerp(b, LEAF_TIP_B, tip);
  const fr = smoothstep(0.86, 1.0, av) * 0.22;
  r = lerp(r, 0.34, fr); g = lerp(g, 0.46, fr); b = lerp(b, 0.28, fr);
  if (rand() < 0.05) { const s = 0.4 + rand() * 0.25; r *= s; g *= s; b *= s; }
  const j = 0.9 + rand() * 0.2;
  out[0] = r * j; out[1] = g * j; out[2] = b * j;
  out[3] = lerp(0.96, 0.82, smoothstep(0.62, 1.0, av));
  out[4] = fr * 0.3 + rib * 0.06;
}

/** Stem epidermis: dark forest-olive fibers with faint lime streaks. */
export function sampleStemColor(rand: Rand, t: number, out: Float32Array): void {
  let r = lerp(0.055, 0.145, t), g = lerp(0.122, 0.278, t), b = lerp(0.031, 0.086, t);
  if (rand() < 0.1) { r = lerp(r, 0.40, 0.3); g = lerp(g, 0.62, 0.3); b = lerp(b, 0.12, 0.3); }
  const j = 0.88 + rand() * 0.24;
  out[0] = r * j; out[1] = g * j; out[2] = b * j;
  out[3] = 0.95; out[4] = 0;
}
