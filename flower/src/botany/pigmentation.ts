/** Procedural Stargazer pigmentation (v3 polish), baked per-splat in the worker. */

import { hash2, type Rand } from '../core/prng';
import { lerp, smoothstep } from '../core/math';

// Frozen v3 Stargazer palette.
const THROAT_R = 93 / 255, THROAT_G = 168 / 255, THROAT_B = 20 / 255;    // #5da814 emerald-chartreuse throat
const RIB_R = 196 / 255, RIB_G = 245 / 255, RIB_B = 44 / 255;            // #c4f52c lime-yellow midrib star
const CRIMS_R = 130 / 255, CRIMS_G = 0 / 255, CRIMS_B = 52 / 255;        // #820034 velvety ruby-crimson inner blade
const MAG_R = 236 / 255, MAG_G = 24 / 255, MAG_B = 116 / 255;            // #ec1874 saturated magenta-pink outer
const SPOT_R = 20 / 255, SPOT_G = 0 / 255, SPOT_B = 8 / 255;             // #140008 crisp burgundy-black papillae
const FROST_R = 1.0, FROST_G = 244 / 255, FROST_B = 250 / 255;           // #fff4fa luminous rose-white margin

export interface PigmentOpts {
  /** 0 = turgid primary, 1 = fully wilted (dusky mauve, dim, less frost). */
  wilt: number;
  /** 0 = full magenta blade, 1 = lime-dominant bud scale. */
  greenShift: number;
  /** Multiplier on the frosted rim (bud/wilted get less). */
  frostDamp: number;
}

/** out[0..3] = rgba, out[4] = splat boost (speckle/frost, forces crisp grain class). */
export function sampleTepalColor(rand: Rand, u: number, v: number, opts: PigmentOpts, out: Float32Array): void {
  const av = Math.abs(v);
  // Rich velvet crimson-to-magenta blade.
  const t = lerp(0.22, 1.0, smoothstep(0.0, 1.0, u * 0.82 + av * 0.18));
  let r = lerp(CRIMS_R, MAG_R, t);
  let g = lerp(CRIMS_G, MAG_G, t);
  let b = lerp(CRIMS_B, MAG_B, t);

  // Luminous chartreuse throat-to-midrib star extending ~65% down the petal:
  // m_rib = exp(-(v / (0.14 (1 - 0.55 u)))^2) * smoothstep(0.72, 0.08, u)
  const rw = 0.14 * (1 - 0.55 * u);
  const mRib = Math.exp(-((v / rw) * (v / rw))) * smoothstep(0.72, 0.08, u);
  const ribK = smoothstep(0.06, 0.30, u); // emerald throat -> lime-yellow midrib
  const rc = lerp(THROAT_R, RIB_R, ribK);
  const gc = lerp(THROAT_G, RIB_G, ribK);
  const bc = lerp(THROAT_B, RIB_B, ribK);
  const km = Math.min(1, mRib * 1.3);
  r = lerp(r, rc, km); g = lerp(g, gc, km); b = lerp(b, bc, km);

  // Distinct dark papillae speckles: jittered 2D cell noise on (16u, 10v),
  // gated to u in [0.14, 0.66], |v| < 0.68; crisp dark burgundy-black inside the radius.
  let boost = 0;
  if (u >= 0.14 && u <= 0.66 && av < 0.68) {
    const su = 16 * u, sv = 10 * v;
    const ci = Math.floor(su), cj = Math.floor(sv);
    let minD2 = 1e9, cellR = 0.2;
    for (let a = -1; a <= 1; a++) {
      for (let b2 = -1; b2 <= 1; b2++) {
        const i = ci + a, j = cj + b2;
        const h1 = hash2(i, j);
        const h2 = hash2(i * 31 + 7, j * 17 + 3);
        const dx = su - (i + h1), dy = sv - (j + h2);
        const d2 = dx * dx + dy * dy;
        if (d2 < minD2) { minD2 = d2; cellR = 0.15 + 0.11 * hash2(i + 101, j - 57); }
      }
    }
    if (minD2 < cellR * cellR) {
      const s = Math.min(1, smoothstep(cellR, cellR * 0.6, Math.sqrt(minD2)) * 1.7) * (1 - Math.min(1, mRib * 1.2));
      r = lerp(r, SPOT_R, s); g = lerp(g, SPOT_G, s); b = lerp(b, SPOT_B, s);
      boost += 0.8 * s;
    }
  }

  // Continuous glowing white margin all the way around every tepal.
  let fr = Math.max(smoothstep(0.85, 1.0, av), smoothstep(0.90, 1.0, u)) * opts.frostDamp;
  fr *= 1 - opts.wilt * 0.6;
  if (fr > 0) {
    r = lerp(r, FROST_R, fr * 0.85); g = lerp(g, FROST_G, fr * 0.85); b = lerp(b, FROST_B, fr * 0.85);
    boost += fr * 0.2;
  }

  // Bud scale chartreuse blush (kept for the closed-bud scale blending).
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
  let alpha = lerp(0.97, 0.84, smoothstep(0.62, 1.0, av)) - opts.wilt * 0.08;
  if (fr > 0.5) alpha = Math.min(alpha, 0.88);

  out[0] = r * j; out[1] = g * j; out[2] = b * j; out[3] = alpha;
  out[4] = boost;
}

/** Lanceolate leaf blade: deep emerald-olive (#0b1a06 -> #284514) with crimson-tinted tips. */
export function sampleLeafColor(rand: Rand, u: number, v: number, out: Float32Array): void {
  const av = Math.abs(v);
  let r = lerp(0.078, 0.216, u), g = lerp(0.176, 0.376, u), b = lerp(0.043, 0.106, u);
  const rib = Math.exp(-((v / 0.13) * (v / 0.13))) * Math.pow(1 - u, 1.3);
  r = lerp(r, 0.27, rib * 0.4); g = lerp(g, 0.48, rib * 0.45); b = lerp(b, 0.09, rib * 0.4);
  const tip = smoothstep(0.80, 1.0, u) * 0.4;
  r = lerp(r, 92 / 255, tip); g = lerp(g, 22 / 255, tip); b = lerp(b, 42 / 255, tip);
  const fr = smoothstep(0.86, 1.0, av) * 0.22;
  r = lerp(r, 0.30, fr); g = lerp(g, 0.42, fr); b = lerp(b, 0.26, fr);
  if (rand() < 0.05) { const s = 0.4 + rand() * 0.25; r *= s; g *= s; b *= s; }
  const j = 0.9 + rand() * 0.2;
  out[0] = r * j; out[1] = g * j; out[2] = b * j;
  out[3] = lerp(0.96, 0.85, smoothstep(0.62, 1.0, av));
  out[4] = fr * 0.3 + rib * 0.06;
}

/** Stem epidermis: deep moody forest-olive fibers with faint lime streaks. */
export function sampleStemColor(rand: Rand, t: number, out: Float32Array): void {
  let r = lerp(0.070, 0.196, t), g = lerp(0.161, 0.345, t), b = lerp(0.039, 0.102, t);
  if (rand() < 0.1) { r = lerp(r, 0.36, 0.3); g = lerp(g, 0.58, 0.3); b = lerp(b, 0.11, 0.3); }
  const j = 0.88 + rand() * 0.24;
  out[0] = r * j; out[1] = g * j; out[2] = b * j;
  out[3] = 0.95; out[4] = 0;
}
