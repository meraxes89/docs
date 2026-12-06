/**
 * Bouquet assembly (v2 calibration): 3 hero lilies + 1 wilted + 1 closed bud
 * placed at exact axis-specified centers, 5 stochastic Bishop-framed stems,
 * sweeping dark-olive lanceolate leaves framing the lower/outer edges.
 * Exact SURF budget: 3x22,000 + 14,000 + 6,000 + 8,000 stems + 16,000 leaves = 110,000.
 * Exact FUZZ budget: 29,750 petal margins + 3,500 leaf edges + 1,750 bud contour = 35,000.
 */

import { axisBasis, bezier3, bishopFrames, lerp, smoothstep } from '../core/math';
import { buildTepalTable, sampleTepalUV, tepalPoint, tepalWidth, type TepalShape, type TepalTable } from './tepal';
import { sampleLeafColor, sampleStemColor, sampleTepalColor, type PigmentOpts } from './pigmentation';
import { ScenePacker } from '../pipeline/packer';
import { BUDGETS, ORGANS } from '../core/contracts';
import type { Rand } from '../core/prng';

interface FlowerSpec {
  x: number; y: number; z: number;
  ax: number; ay: number; az: number; // facing axis (normalized)
  scale: number;
  phase: number;
  wilt: number;
  green: number;
  frost: number;
  outerShape: TepalShape;
  innerShape: TepalShape;
  outerSplats: number;
  innerSplats: number;
  outerFuzz: number;
  innerFuzz: number;
  fuzzPad: number; // extra hairs on the first tepal (exact-budget top-up)
  stamenFil: number;
  stamenAnth: number;
  pistilSplats: number;
  organ: number;
}

// --- v2 tepal silhouettes (Fix 2) -----------------------------------------
const OUTER_SHAPE: TepalShape = { len: 0.72, wMax: 0.24, theta0: 0.35, alpha: 1.55, cup: 0.045, ruffle: 0.028, phase: 0 };
const INNER_SHAPE: TepalShape = { len: 0.68, wMax: 0.20, theta0: 0.35, alpha: 1.55, cup: 0.045, ruffle: 0.028, phase: 0 };
const WILTED_OUTER: TepalShape = { len: 0.62, wMax: 0.21, theta0: 0.40, alpha: 1.75, cup: 0.030, ruffle: 0.032, phase: 0 };
const WILTED_INNER: TepalShape = { len: 0.58, wMax: 0.18, theta0: 0.40, alpha: 1.75, cup: 0.030, ruffle: 0.032, phase: 0 };
const BUD_SHAPE: TepalShape = { len: 0.34, wMax: 0.055, theta0: 0.14, alpha: 0.55, cup: 0.012, ruffle: 0.005, phase: 0 };

/** Exact bouquet coordinates & tilted facing axes (Fix 5). */
const FLOWERS: FlowerSpec[] = [
  { // Hero Lily 1 (upper-left)
    x: -0.42, y: 0.25, z: 0.08, ax: -0.72, ay: 0.28, az: 0.63, scale: 1.05, phase: 0.13, wilt: 0, green: 0, frost: 1.0,
    outerShape: OUTER_SHAPE, innerShape: INNER_SHAPE, outerSplats: 3700, innerSplats: 2900, outerFuzz: 1450, innerFuzz: 1450, fuzzPad: 0,
    stamenFil: 120, stamenAnth: 150, pistilSplats: 580, organ: ORGANS.TEPAL,
  },
  { // Hero Lily 2 (upper-right)
    x: 0.52, y: 0.18, z: 0.28, ax: 0.30, ay: 0.02, az: 0.45, scale: 1.00, phase: 0.47, wilt: 0, green: 0, frost: 1.0,
    outerShape: OUTER_SHAPE, innerShape: INNER_SHAPE, outerSplats: 3700, innerSplats: 2900, outerFuzz: 1450, innerFuzz: 1450, fuzzPad: 0,
    stamenFil: 120, stamenAnth: 150, pistilSplats: 580, organ: ORGANS.TEPAL,
  },
  { // Hero Lily 3 (lower-left)
    x: -0.60, y: -0.85, z: 0.12, ax: -0.42, ay: -0.25, az: 0.87, scale: 0.95, phase: 0.83, wilt: 0, green: 0, frost: 1.0,
    outerShape: OUTER_SHAPE, innerShape: INNER_SHAPE, outerSplats: 3700, innerSplats: 2900, outerFuzz: 1450, innerFuzz: 1450, fuzzPad: 0,
    stamenFil: 120, stamenAnth: 150, pistilSplats: 580, organ: ORGANS.TEPAL,
  },
  { // Wilted Lily (lower-right), hanging axis
    x: 0.78, y: -0.80, z: -0.10, ax: 0.22, ay: -0.95, az: 0.25, scale: 0.82, phase: 0.29, wilt: 0.85, green: 0, frost: 0.35,
    outerShape: WILTED_OUTER, innerShape: WILTED_INNER, outerSplats: 2150, innerSplats: 1850, outerFuzz: 608, innerFuzz: 608, fuzzPad: 2,
    stamenFil: 120, stamenAnth: 150, pistilSplats: 380, organ: ORGANS.TEPAL,
  },
  { // Closed Bud (top-center), upright axis
    x: 0.34, y: 1.20, z: -0.30, ax: 0.25, ay: 0.95, az: 0.05, scale: 0.75, phase: 0.66, wilt: 0, green: 0.95, frost: 0.3,
    outerShape: BUD_SHAPE, innerShape: BUD_SHAPE, outerSplats: 1000, innerSplats: 1000, outerFuzz: 292, innerFuzz: 291, fuzzPad: 1,
    stamenFil: 0, stamenAnth: 0, pistilSplats: 0, organ: ORGANS.BUD_SCALE,
  },
];

interface LeafSpec { stem: number; t: number; psi: number; len: number; w: number; th0: number; al: number; roll: number; }

/** Sweeping blades framing the lower and outer edges. */
const LEAVES: LeafSpec[] = [
  { stem: 0, t: 0.30, psi: 2.30, len: 0.80, w: 0.10, th0: 0.85, al: 1.05, roll: -0.10 },
  { stem: 1, t: 0.26, psi: 3.55, len: 0.85, w: 0.105, th0: 0.90, al: 1.10, roll: 0.12 },
  { stem: 1, t: 0.48, psi: 4.45, len: 0.60, w: 0.082, th0: 0.75, al: 1.25, roll: -0.18 },
  { stem: 2, t: 0.30, psi: 0.55, len: 0.78, w: 0.10, th0: 0.88, al: 1.08, roll: 0.15 },
  { stem: 2, t: 0.50, psi: 5.50, len: 0.55, w: 0.080, th0: 0.72, al: 1.30, roll: 0.08 },
  { stem: 3, t: 0.26, psi: 1.40, len: 0.72, w: 0.095, th0: 0.95, al: 0.95, roll: -0.06 },
  { stem: 4, t: 0.32, psi: 5.65, len: 0.58, w: 0.078, th0: 0.70, al: 1.15, roll: 0.10 },
];

const STEM_SPLATS = 1600; // per stem, stochastic (no ring stepping)
const STEM_STEPS = 64;
const FUZZ_LEAF = 500;

// Shared scratch (worker-side, not render-loop): [x,y,z, nx,ny,nz, W]
const P = new Float32Array(7);
const UV = new Float32Array(2);
const COL = new Float32Array(5);
const B3 = new Float32Array(3);
const BASIS = new Float32Array(9);

function pushTepalSplats(pack: ScenePacker, rand: Rand, f: FlowerSpec, basis: Float32Array,
  tab: TepalTable, beta: number, psi: number, count: number): void {
  const opts: PigmentOpts = { wilt: f.wilt, greenShift: f.green, frostDamp: f.frost };
  const cb = Math.cos(beta), sb = Math.sin(beta);
  // Tepal frame in flower-local space: arch plane spans (e_r, up); width spans e_t.
  const erx = Math.sin(psi), erz = Math.cos(psi);
  const etx = Math.cos(psi), etz = -Math.sin(psi);
  const flex = 1 + f.wilt * 0.35;
  const budK = f.organ === ORGANS.BUD_SCALE ? 0.82 : 1;
  for (let k = 0; k < count; k++) {
    sampleTepalUV(tab, rand, UV);
    const u = UV[0], v = UV[1], av = Math.abs(v);
    tepalPoint(tab, u, v, P, 0);
    const rx = P[0] * cb + P[1] * sb;
    const ry = -P[0] * sb + P[1] * cb;
    const rw = P[2];
    const fx = rx * erx + rw * etx;
    const fy = ry;
    const fz = rx * erz + rw * etz;
    const wx = basis[0] * fx + basis[1] * fy + basis[2] * fz;
    const wy = basis[3] * fx + basis[4] * fy + basis[5] * fz;
    const wz = basis[6] * fx + basis[7] * fy + basis[8] * fz;
    sampleTepalColor(rand, u, v, opts, COL);
    const nR = P[3] * cb + P[4] * sb, nU = -P[3] * sb + P[4] * cb, nW = P[5];
    const nfx = nR * erx + nW * etx, nfy = nU, nfz = nR * erz + nW * etz;
    const nwx = basis[0] * nfx + basis[1] * nfy + basis[2] * nfz;
    const nwy = basis[3] * nfx + basis[4] * nfy + basis[5] * nfz;
    const nwz = basis[6] * nfx + basis[7] * nfy + basis[8] * nfz;
    const nl = Math.hypot(nwx, nwy, nwz) || 1;
    // Micro-grain: petal 1.6-2.4px, speckles up to 2.6px, rim frost 1.2-1.8px.
    const fr = Math.max(smoothstep(0.82, 1.0, av), smoothstep(0.88, 1.0, u)) * f.frost * (1 - f.wilt * 0.6);
    const size = (0.0072 + COL[4] * 0.0030) * (0.85 + 0.3 * rand()) * budK * (1 - fr * 0.28);
    const rim = COL[4] + Math.max(0, av - 0.75) * 0.6;
    pack.pushSurf(
      f.x + wx * f.scale, f.y + wy * f.scale, f.z + wz * f.scale,
      COL[0], COL[1], COL[2], COL[3],
      f.phase, 1, u * flex, av,
      size, 0.35 + rand() * 0.3, rand(), f.organ,
      nwx / nl, nwy / nl, nwz / nl, rim,
    );
  }
}

/** High-density outward velvet rim fuzz (Fix 4): base #ffe8f4 a=0.55 -> tip a=0. */
function emitTepalFuzz(pack: ScenePacker, rand: Rand, f: FlowerSpec, basis: Float32Array,
  tab: TepalTable, beta: number, psi: number, count: number): void {
  const cb = Math.cos(beta), sb = Math.sin(beta);
  const erx = Math.sin(psi), erz = Math.cos(psi);
  const etx = Math.cos(psi), etz = -Math.sin(psi);
  const flex = 1 + f.wilt * 0.35;
  const isBud = f.organ === ORGANS.BUD_SCALE;
  for (let h = 0; h < count; h++) {
    let u: number, sv: number;
    if (!isBud && rand() < 0.3) {
      // Tip fringe: u > 0.85.
      u = 0.85 + rand() * 0.15;
      sv = 1 - Math.pow(rand(), 2.2);
      sv = rand() < 0.5 ? -sv : sv;
    } else {
      u = rand();
      for (let k = 0; k < 8; k++) {
        const c = rand();
        if (rand() < tepalWidth(tab, c) / tab.wMax) { u = c; break; }
        u = c;
      }
      sv = (0.78 + 0.22 * rand()) * (rand() < 0.5 ? -1 : 1);
    }
    tepalPoint(tab, u, sv, P, 0);
    const rx = P[0] * cb + P[1] * sb;
    const ry = -P[0] * sb + P[1] * cb;
    const rw = P[2];
    const fx = rx * erx + rw * etx;
    const fz = rx * erz + rw * etz;
    const bx = f.x + (basis[0] * fx + basis[1] * ry + basis[2] * fz) * f.scale;
    const by = f.y + (basis[3] * fx + basis[4] * ry + basis[5] * fz) * f.scale;
    const bz = f.z + (basis[6] * fx + basis[7] * ry + basis[8] * fz) * f.scale;
    const nR = P[3] * cb + P[4] * sb, nU = -P[3] * sb + P[4] * cb, nW = P[5];
    // outwardMarginDir + 0.45 * normal + random jitter
    const jx = (rand() - 0.5) * 0.6, jy = (rand() - 0.5) * 0.6, jz = (rand() - 0.5) * 0.6;
    const mfx = etx * Math.sign(sv) * 0.85 + erx * 0.3 + nR * 0.45 + jx;
    const mfy = nU * 0.45 + 0.10 + jy;
    const mfz = etz * Math.sign(sv) * 0.85 + erz * 0.3 + nW * 0.45 + jz;
    let dx = basis[0] * mfx + basis[1] * mfy + basis[2] * mfz;
    let dy = basis[3] * mfx + basis[4] * mfy + basis[5] * mfz;
    let dz = basis[6] * mfx + basis[7] * mfy + basis[8] * mfz;
    const dl = Math.hypot(dx, dy, dz) || 1;
    dx /= dl; dy /= dl; dz /= dl;
    const len = (isBud ? 0.010 + 0.014 * rand() : 0.018 + 0.037 * rand()) * f.scale;
    const glow = 0.9 + 0.1 * rand();
    pack.pushFuzz(
      bx, by, bz, bx + dx * len, by + dy * len, bz + dz * len,
      glow, glow * 0.91, glow * 0.956, isBud ? 0.26 * (0.7 + 0.4 * rand()) : 0.36 * (0.55 + 0.3 * rand()), 0,
      f.phase, 1, u * flex, Math.abs(sv),
    );
  }
}

/** Delicate protruding stamens + micro-point anthers + central pistil (Fix 2). */
function pushStamensAndPistil(pack: ScenePacker, rand: Rand, f: FlowerSpec, basis: Float32Array): void {
  if (f.stamenFil <= 0) return;
  for (let i = 0; i < 6; i++) {
    const psi = i * Math.PI / 3 + Math.PI / 6 + (rand() - 0.5) * 0.15;
    const erx = Math.sin(psi), erz = Math.cos(psi);
    const etx = Math.cos(psi), etz = -Math.sin(psi);
    const L = 0.36 + rand() * 0.08;
    // Filament: ~120 lime-to-blush micro-points arching forward out of the throat.
    for (let k = 0; k < f.stamenFil; k++) {
      const s = (k + rand()) / f.stamenFil;
      const gamma = 0.25 + 1.35 * Math.pow(s, 1.3);
      const rr = L * s * Math.sin(gamma) * 0.8 + (rand() - 0.5) * 0.0028;
      const hh = 0.02 + L * s * Math.cos(gamma) + (rand() - 0.5) * 0.0028;
      const ww = (rand() - 0.5) * 0.0028;
      const lx = erx * rr + etx * ww, lyy = hh, lz = erz * rr + etz * ww;
      const wx = basis[0] * lx + basis[1] * lyy + basis[2] * lz;
      const wy = basis[3] * lx + basis[4] * lyy + basis[5] * lz;
      const wz = basis[6] * lx + basis[7] * lyy + basis[8] * lz;
      const pmix = smoothstep(0.4, 1, s);
      pack.pushSurf(
        f.x + wx * f.scale, f.y + wy * f.scale, f.z + wz * f.scale,
        lerp(0.62, 0.92, pmix) * (0.9 + rand() * 0.2),
        lerp(0.88, 0.66, pmix) * (0.9 + rand() * 0.2),
        lerp(0.16, 0.74, pmix) * (0.9 + rand() * 0.2),
        0.95, f.phase, 1, 0.55 + 0.45 * s, 0,
        0.0056, 0.5, rand(), ORGANS.STAMEN,
        0, 1, 0, 0.1,
      );
    }
    // Anther: tiny elongated tilted oval of deep rust-brown/cinnamon micro-points.
    const g1 = 0.25 + 1.35;
    const aDirR = Math.sin(g1) * 0.8, aDirY = Math.cos(g1);
    const tipR = L * Math.sin(g1) * 0.8, tipH = 0.02 + L * Math.cos(g1);
    for (let k = 0; k < f.stamenAnth; k++) {
      const q = rand() - 0.5;
      const jx = (rand() - 0.5) * 0.026, jy = (rand() - 0.5) * 0.020, jz2 = (rand() - 0.5) * 0.026;
      const rr = tipR + aDirR * q * 0.055 + jx;
      const hh = tipH + aDirY * q * 0.055 + jy;
      const ww = jz2;
      const lx = erx * rr + etx * ww, lyy = hh, lz = erz * rr + etz * ww;
      const wx = basis[0] * lx + basis[1] * lyy + basis[2] * lz;
      const wy = basis[3] * lx + basis[4] * lyy + basis[5] * lz;
      const wz = basis[6] * lx + basis[7] * lyy + basis[8] * lz;
      const rt = rand();
      const j = 0.85 + rand() * 0.3;
      pack.pushSurf(
        f.x + wx * f.scale, f.y + wy * f.scale, f.z + wz * f.scale,
        lerp(0.353, 0.612, rt) * j, lerp(0.094, 0.204, rt) * j, lerp(0.031, 0.071, rt) * j,
        0.96, f.phase, 1, 1, 0,
        0.0050, 0.55, rand(), ORGANS.STAMEN,
        0, 1, 0, 0.12,
      );
    }
  }
  // Central pistil, slightly longer, subtle lime-pink stigma.
  const nP = f.pistilSplats;
  for (let k = 0; k < nP; k++) {
    const isStigma = k > nP * 0.8 && rand() < 0.8;
    const s = isStigma ? 0.86 + rand() * 0.14 : rand();
    const hh = 0.02 + s * 0.46;
    const rr = isStigma ? (rand() - 0.5) * 0.02 : Math.pow(s, 2) * 0.014;
    const ww = isStigma ? (rand() - 0.5) * 0.02 : (rand() - 0.5) * 0.005;
    const lx = rr, lyy = hh, lz = ww;
    const wx = basis[0] * lx + basis[1] * lyy + basis[2] * lz;
    const wy = basis[3] * lx + basis[4] * lyy + basis[5] * lz;
    const wz = basis[6] * lx + basis[7] * lyy + basis[8] * lz;
    const j = 0.9 + rand() * 0.2;
    pack.pushSurf(
      f.x + wx * f.scale, f.y + wy * f.scale, f.z + wz * f.scale,
      (isStigma ? 0.90 : 0.66) * j, (isStigma ? 0.82 : 0.84) * j, (isStigma ? 0.70 : 0.46) * j,
      0.95, f.phase, 1, 0.45 + 0.5 * s, 0,
      isStigma ? 0.0055 : 0.0052, 0.5, rand(), ORGANS.STYLE,
      0, 1, 0, isStigma ? 0.35 : 0.08,
    );
  }
}

interface StemGeo { pts: Float32Array; frames: Float32Array; phase: number; }

function buildStemGeo(rand: Rand, f: FlowerSpec, droop: boolean): StemGeo {
  const p0x = f.x * 0.18 + (rand() - 0.5) * 0.10, p0y = -1.42 + (rand() - 0.5) * 0.08, p0z = f.z * 0.18 + (rand() - 0.5) * 0.10;
  const p3x = f.x, p3y = f.y - 0.01, p3z = f.z;
  let p1x = lerp(p0x, p3x, 0.30) + (rand() - 0.5) * 0.20, p1y = p0y + 0.44, p1z = lerp(p0z, p3z, 0.30) + (rand() - 0.5) * 0.20;
  let p2x = lerp(p0x, p3x, 0.68) + (rand() - 0.5) * 0.24, p2y = p3y - 0.36, p2z = lerp(p0z, p3z, 0.68) + (rand() - 0.5) * 0.24;
  if (droop) { p1y += 0.12; p1x -= 0.07; p2y += 0.40; p2x -= 0.05; p2z += 0.04; }
  const pts = new Float32Array(STEM_STEPS * 3);
  for (let i = 0; i < STEM_STEPS; i++) {
    bezier3(B3, p0x, p0y, p0z, p1x, p1y, p1z, p2x, p2y, p2z, p3x, p3y, p3z, i / (STEM_STEPS - 1));
    pts[i * 3] = B3[0]; pts[i * 3 + 1] = B3[1]; pts[i * 3 + 2] = B3[2];
  }
  const frames = new Float32Array((STEM_STEPS - 1) * 9);
  bishopFrames(frames, pts, STEM_STEPS);
  return { pts, frames, phase: f.phase };
}

/** Stochastic stem sampling (Fix 1): pure (t, theta) random jitter — no ring stripes. */
function pushStem(pack: ScenePacker, rand: Rand, g: StemGeo): void {
  const nSeg = STEM_STEPS - 1;
  for (let k = 0; k < STEM_SPLATS; k++) {
    const t = rand();
    const fi = Math.min(nSeg - 1e-6, t * nSeg);
    const i = fi | 0;
    const ft = fi - i;
    // Spine + interpolated Bishop frame at arbitrary t.
    const sx = g.pts[i * 3] + (g.pts[i * 3 + 3] - g.pts[i * 3]) * ft;
    const sy = g.pts[i * 3 + 1] + (g.pts[i * 3 + 4] - g.pts[i * 3 + 1]) * ft;
    const sz = g.pts[i * 3 + 2] + (g.pts[i * 3 + 5] - g.pts[i * 3 + 2]) * ft;
    const o = i * 9;
    let nx = g.frames[o + 3] + (g.frames[o + 12] - g.frames[o + 3]) * ft;
    let ny = g.frames[o + 4] + (g.frames[o + 13] - g.frames[o + 4]) * ft;
    let nz = g.frames[o + 5] + (g.frames[o + 14] - g.frames[o + 5]) * ft;
    let bx = g.frames[o + 6] + (g.frames[o + 15] - g.frames[o + 6]) * ft;
    let by = g.frames[o + 7] + (g.frames[o + 16] - g.frames[o + 7]) * ft;
    let bz = g.frames[o + 8] + (g.frames[o + 17] - g.frames[o + 8]) * ft;
    const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
    const bl = Math.hypot(bx, by, bz) || 1; bx /= bl; by /= bl; bz /= bl;
    // Thin delicate stalk: radius 0.036 -> 0.028 with organic wobble.
    const r = lerp(0.036, 0.028, t) * (0.82 + 0.36 * rand()) + 0.0012 * Math.sin(t * 17 + 3);
    const th = rand() * Math.PI * 2;
    const cx = Math.cos(th), sxn = Math.sin(th);
    sampleStemColor(rand, t, COL);
    pack.pushSurf(
      sx + (nx * cx + bx * sxn) * r, sy + (ny * cx + by * sxn) * r, sz + (nz * cx + bz * sxn) * r,
      COL[0], COL[1], COL[2], COL[3],
      g.phase, t, 0, 0,
      0.0065 * (0.85 + 0.3 * rand()), 0.5, rand(), ORGANS.STEM,
      nx * cx + bx * sxn, ny * cx + by * sxn, nz * cx + bz * sxn, 0.05,
    );
  }
}

function pushLeaf(pack: ScenePacker, rand: Rand, ls: LeafSpec, g: StemGeo, splats: number, fuzz: number): void {
  const iA = Math.round(ls.t * (STEM_STEPS - 1));
  const ax = g.pts[iA * 3], ay = g.pts[iA * 3 + 1], az = g.pts[iA * 3 + 2];
  const ox = Math.sin(ls.psi), oz = Math.cos(ls.psi);       // outward dir
  const ex = Math.cos(ls.psi), ez = -Math.sin(ls.psi);      // width dir
  const shape: TepalShape = {
    len: ls.len * (0.92 + rand() * 0.16), wMax: ls.w * (0.9 + rand() * 0.2),
    theta0: ls.th0 + (rand() - 0.5) * 0.12, alpha: ls.al + (rand() - 0.5) * 0.2,
    cup: ls.w * 0.34, ruffle: 0.010, phase: rand() * Math.PI * 2,
  };
  const tab = buildTepalTable(shape);
  const cr = Math.cos(ls.roll), sr = Math.sin(ls.roll);
  for (let k = 0; k < splats; k++) {
    sampleTepalUV(tab, rand, UV);
    const u = UV[0], v = UV[1], av = Math.abs(v);
    tepalPoint(tab, u, v, P, 0);
    const ry = P[1] * cr - P[2] * sr;
    const rz = P[1] * sr + P[2] * cr;
    const px = ax + ox * P[0] + ex * rz;
    const py = ay + ry;
    const pz = az + oz * P[0] + ez * rz;
    sampleLeafColor(rand, u, v, COL);
    const nry = P[4] * cr - P[5] * sr;
    const nrz = P[4] * sr + P[5] * cr;
    const npx = ox * P[3] + ex * nrz;
    const npy = nry;
    const npz = oz * P[3] + ez * nrz;
    const nl = Math.hypot(npx, npy, npz) || 1;
    pack.pushSurf(
      px, py, pz, COL[0], COL[1], COL[2], COL[3],
      g.phase, ls.t, u * 0.75, av,
      0.0070 + COL[4] * 0.002, 0.4 + rand() * 0.25, rand(), ORGANS.LEAF,
      npx / nl, npy / nl, npz / nl, COL[4],
    );
  }
  for (let h = 0; h < fuzz; h++) {
    let u = rand();
    for (let q = 0; q < 8; q++) { const c = rand(); if (rand() < tepalWidth(tab, c) / tab.wMax) { u = c; break; } }
    const sv = (0.85 + 0.15 * rand()) * (rand() < 0.5 ? -1 : 1);
    tepalPoint(tab, u, sv, P, 0);
    const ry = P[1] * cr - P[2] * sr;
    const rz = P[1] * sr + P[2] * cr;
    const bx2 = ax + ox * P[0] + ex * rz;
    const by2 = ay + ry;
    const bz2 = az + oz * P[0] + ez * rz;
    const nry = P[4] * cr - P[5] * sr;
    const nrz = P[4] * sr + P[5] * cr;
    let dx = ox * P[3] + ex * nrz + ex * Math.sign(sv) * 0.85;
    let dy = nry + 0.12;
    let dz = oz * P[3] + ez * nrz + ez * Math.sign(sv) * 0.85;
    const dl = Math.hypot(dx, dy, dz) || 1;
    const len = 0.02 + 0.03 * rand();
    pack.pushFuzz(
      bx2, by2, bz2, bx2 + dx / dl * len, by2 + dy / dl * len, bz2 + dz / dl * len,
      0.75, 0.85, 0.65, 0.3 * (0.7 + 0.4 * rand()), 0,
      g.phase, ls.t, u * 0.75, Math.abs(sv),
    );
  }
}

export function buildBouquet(pack: ScenePacker, rand: Rand): void {
  // Flowers: tepals (SURF + rim fuzz) + stamens + pistil.
  for (const f of FLOWERS) {
    axisBasis(BASIS, f.ax, f.ay, f.az);
    for (let i = 0; i < 6; i++) {
      const outer = i % 2 === 0;
      const psi = i * Math.PI / 3 + (rand() - 0.5) * 0.10;
      const beta = (outer ? 0.14 : 0.05) + (rand() - 0.5) * 0.06;
      const base = outer ? f.outerShape : f.innerShape;
      const shape: TepalShape = {
        len: base.len * (1 + (rand() - 0.5) * 0.10),
        wMax: base.wMax * (1 + (rand() - 0.5) * 0.08),
        theta0: base.theta0 + (rand() - 0.5) * 0.06,
        alpha: base.alpha * (1 + (rand() - 0.5) * 0.08),
        cup: base.cup,
        ruffle: base.ruffle * (1 + (rand() - 0.5) * 0.2),
        phase: rand() * Math.PI * 2,
      };
      const tab = buildTepalTable(shape);
      const count = outer ? f.outerSplats : f.innerSplats;
      const fuzz = (outer ? f.outerFuzz : f.innerFuzz) + (i === 0 ? f.fuzzPad : 0);
      pushTepalSplats(pack, rand, f, BASIS, tab, beta, psi, count);
      emitTepalFuzz(pack, rand, f, BASIS, tab, beta, psi, fuzz);
    }
    pushStamensAndPistil(pack, rand, f, BASIS);
  }

  // Stems: stochastic organic fibers, exact 5 * 1600.
  const geos: StemGeo[] = [];
  for (let i = 0; i < FLOWERS.length; i++) {
    const g = buildStemGeo(rand, FLOWERS[i], FLOWERS[i].wilt > 0.5);
    geos.push(g);
    pushStem(pack, rand, g);
  }

  // Leaves absorb the remaining SURF budget exactly.
  const surfRem = BUDGETS.SURF - pack.surfCount;
  const perLeaf = Math.floor(surfRem / LEAVES.length);
  const surfExtra = surfRem - perLeaf * LEAVES.length;
  for (let i = 0; i < LEAVES.length; i++) {
    pushLeaf(pack, rand, LEAVES[i], geos[LEAVES[i].stem],
      perLeaf + (i < surfExtra ? 1 : 0), FUZZ_LEAF);
  }
}
