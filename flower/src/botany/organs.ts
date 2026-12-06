/**
 * Bouquet assembly (v3 polish): 3 large hero lilies + 1 wilted + 1 pointed
 * teardrop bud tucked between the upper blooms, 5 stochastic Bishop-framed
 * stems, broad sweeping emerald-olive blades framing the lower/outer edges.
 * Two-scale splat strategy: ~65% plush soft-gaussian interior fill (no
 * pinholes) + ~35% crisp grain for speckles/frost. Exact budgets:
 * SURF: 3x115,500 heroes + 28,000 wilted + 4,200 bud + 13,500 stems +
 * leaves-absorb => 430,000. FUZZ: 27,000+4,500 petal margins + 3,500 leaf
 * edges = 35,000.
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
  stamenFil: number;
  stamenAnth: number;
  pistilSplats: number;
}

// --- v3 plump tepal silhouettes (Fix 2) ------------------------------------
const OUTER_SHAPE: TepalShape = { len: 0.76, wMax: 0.34, theta0: 0.22, alpha: 1.48, cup: 0.065, ruffle: 0.018, phase: 0 };
const INNER_SHAPE: TepalShape = { len: 0.72, wMax: 0.30, theta0: 0.22, alpha: 1.48, cup: 0.065, ruffle: 0.018, phase: 0 };
const WILTED_OUTER: TepalShape = { len: 0.66, wMax: 0.28, theta0: 0.28, alpha: 1.72, cup: 0.050, ruffle: 0.022, phase: 0 };
const WILTED_INNER: TepalShape = { len: 0.62, wMax: 0.25, theta0: 0.28, alpha: 1.72, cup: 0.050, ruffle: 0.022, phase: 0 };

/** Tight macro bouquet coordinates & tilted facing axes (Fix 1). */
const FLOWERS: FlowerSpec[] = [
  { // Hero Lily 1 (upper-left)
    x: -0.46, y: 0.28, z: 0.08, ax: -0.52, ay: 0.22, az: 0.82, scale: 1.25, phase: 0.13, wilt: 0, green: 0, frost: 1.0,
    outerShape: OUTER_SHAPE, innerShape: INNER_SHAPE, outerSplats: 21500, innerSplats: 16000,
    stamenFil: 240, stamenAnth: 300, pistilSplats: 660,
  },
  { // Hero Lily 2 (upper-right)
    x: 0.48, y: 0.18, z: 0.22, ax: 0.38, ay: 0.05, az: 0.92, scale: 1.22, phase: 0.47, wilt: 0, green: 0, frost: 1.0,
    outerShape: OUTER_SHAPE, innerShape: INNER_SHAPE, outerSplats: 21500, innerSplats: 16000,
    stamenFil: 240, stamenAnth: 300, pistilSplats: 660,
  },
  { // Hero Lily 3 (lower-left)
    x: -0.44, y: -0.68, z: 0.14, ax: -0.32, ay: -0.18, az: 0.93, scale: 1.18, phase: 0.83, wilt: 0, green: 0, frost: 1.0,
    outerShape: OUTER_SHAPE, innerShape: INNER_SHAPE, outerSplats: 21500, innerSplats: 16000,
    stamenFil: 240, stamenAnth: 300, pistilSplats: 660,
  },
  { // Wilted Lily (lower-right), hanging axis
    x: 0.64, y: -0.66, z: -0.08, ax: 0.28, ay: -0.82, az: 0.48, scale: 0.92, phase: 0.29, wilt: 0.85, green: 0, frost: 0.35,
    outerShape: WILTED_OUTER, innerShape: WILTED_INNER, outerSplats: 4800, innerSplats: 3600,
    stamenFil: 240, stamenAnth: 300, pistilSplats: 460,
  },
];

/** Teardrop bud placement: tucked between the upper two hero blooms. */
const BUD = { x: 0.08, y: 0.58, z: -0.18, ax: 0.12, ay: 0.96, az: 0.24, scale: 0.88, phase: 0.66 };
const BUD_SPLATS = 12000;

/** Two-scale splat class world sizes (px at the ~2.35 framing: 629 px/unit). */
const FILL_SIZE_LO = 0.0060, FILL_SIZE_HI = 0.0089;   // 3.2-4.8 px soft velvet fill
const GRAIN_SIZE_LO = 0.0024, GRAIN_SIZE_HI = 0.0041; // 1.3-2.2 px crisp grain
const SPOT_SIZE_LO = 0.0030, SPOT_SIZE_HI = 0.0045;   // 1.6-2.4 px papillae speckles

/** Directional key light for 3D sculptural shading (Fix 2.3). */
const LX = 0.42, LY = 0.62, LZ = 0.66;

interface LeafSpec { stem: number; t: number; psi: number; len: number; w: number; th0: number; al: number; roll: number; }

/** Broad sweeping blades framing the lower and outer edges. */
const LEAVES: LeafSpec[] = [
  { stem: 0, t: 0.16, psi: 2.45, len: 0.72, w: 0.128, th0: 0.95, al: 1.05, roll: -0.10 },
  { stem: 0, t: 0.38, psi: 1.95, len: 0.66, w: 0.118, th0: 0.85, al: 1.15, roll: 0.10 },
  { stem: 1, t: 0.14, psi: 3.70, len: 0.76, w: 0.134, th0: 0.98, al: 1.02, roll: 0.14 },
  { stem: 1, t: 0.36, psi: 4.40, len: 0.60, w: 0.108, th0: 0.78, al: 1.28, roll: -0.16 },
  { stem: 2, t: 0.16, psi: 0.50, len: 0.74, w: 0.132, th0: 0.96, al: 1.04, roll: 0.12 },
  { stem: 2, t: 0.38, psi: 5.55, len: 0.58, w: 0.108, th0: 0.76, al: 1.22, roll: 0.08 },
  { stem: 3, t: 0.18, psi: 1.35, len: 0.70, w: 0.124, th0: 0.90, al: 1.10, roll: -0.08 },
];

const STEM_SPLATS = 2700; // per stem
const STEM_STEPS = 64;
const FUZZ_LEAF = 500;
const FUZZ_PRIMARY = 1500; // per hero tepal (18 tepals => 27,000)
const FUZZ_WILTED = 750;   // per wilted tepal (6 tepals => 4,500)

// Shared scratch (worker-side, not render-loop)
const P = new Float32Array(7);
const UV = new Float32Array(2);
const COL = new Float32Array(5);
const B3 = new Float32Array(3);
const BASIS = new Float32Array(9);

function pushTepalSplats(pack: ScenePacker, rand: Rand, f: FlowerSpec, basis: Float32Array,
  tab: TepalTable, beta: number, psi: number, count: number): void {
  const opts: PigmentOpts = { wilt: f.wilt, greenShift: f.green, frostDamp: f.frost };
  const cb = Math.cos(beta), sb = Math.sin(beta);
  const erx = Math.sin(psi), erz = Math.cos(psi);
  const etx = Math.cos(psi), etz = -Math.sin(psi);
  const flex = 1 + f.wilt * 0.35;
  for (let k = 0; k < count; k++) {
    sampleTepalUV(tab, rand, UV);
    const u = UV[0], v = UV[1], av = Math.abs(v);
    tepalPoint(tab, u, v, P, 0);
    const rx = P[0] * cb + P[1] * sb;
    const ry = -P[0] * sb + P[1] * cb;
    const rw = P[2];
    const fx = rx * erx + rw * etx;
    const fz = rx * erz + rw * etz;
    const wx = basis[0] * fx + basis[1] * ry + basis[2] * fz;
    const wy = basis[3] * fx + basis[4] * ry + basis[5] * fz;
    const wz = basis[6] * fx + basis[7] * ry + basis[8] * fz;
    sampleTepalColor(rand, u, v, opts, COL);
    const nR = P[3] * cb + P[4] * sb, nU = -P[3] * sb + P[4] * cb, nW = P[5];
    const nfx = nR * erx + nW * etx, nfy = nU, nfz = nR * erz + nW * etz;
    const nwx = basis[0] * nfx + basis[1] * nfy + basis[2] * nfz;
    const nwy = basis[3] * nfx + basis[4] * nfy + basis[5] * nfz;
    const nwz = basis[6] * nfx + basis[7] * nfy + basis[8] * nfz;
    const nl = Math.hypot(nwx, nwy, nwz) || 1;
    const nx = nwx / nl, ny = nwy / nl, nz = nwz / nl;
    // 3D sculptural shading: directional key + throat ambient occlusion.
    const shade = (0.62 + 0.38 * Math.max(0, nx * LX + ny * LY + nz * LZ))
      * (0.84 + 0.16 * smoothstep(0.02, 0.28, u));
    const cr = COL[0] * shade, cg = COL[1] * shade, cb2 = COL[2] * shade;
    // Two-scale strategy (Fix 3): speckles & frost stay crisp; ~65% soft plush
    // interior fill; remainder crisp grain.
    const fr = Math.max(smoothstep(0.85, 1.0, av), smoothstep(0.90, 1.0, u)) * f.frost * (1 - f.wilt * 0.6);
    const isSpot = COL[4] > 0.4;
    let soft = false;
    let size: number;
    let alpha = COL[3];
    if (isSpot) {
      size = lerp(SPOT_SIZE_LO, SPOT_SIZE_HI, rand());
    } else if (fr > 0.2) {
      size = lerp(GRAIN_SIZE_LO, GRAIN_SIZE_LO + 0.0010, rand());
    } else if (rand() < 0.65) {
      soft = true;
      size = lerp(FILL_SIZE_LO, FILL_SIZE_HI, rand());
      alpha = 0.62 + 0.18 * rand();
    } else {
      size = lerp(GRAIN_SIZE_LO, GRAIN_SIZE_HI, rand());
    }
    const rim = soft ? 0.05 : COL[4] + Math.max(0, av - 0.75) * 0.6;
    pack.pushSurf(
      f.x + wx * f.scale, f.y + wy * f.scale, f.z + wz * f.scale,
      cr, cg, cb2, alpha,
      f.phase, 1, u * flex, av,
      size, soft ? 1 : 0, rand(), ORGANS.TEPAL,
      nx, ny, nz, rim,
    );
  }
}

/** Uniform misty backlit rim fuzz (Fix 5): arc-length-uniform along the perimeter. */
function emitTepalFuzz(pack: ScenePacker, rand: Rand, f: FlowerSpec, basis: Float32Array,
  tab: TepalTable, beta: number, psi: number, count: number): void {
  const cb = Math.cos(beta), sb = Math.sin(beta);
  const erx = Math.sin(psi), erz = Math.cos(psi);
  const etx = Math.cos(psi), etz = -Math.sin(psi);
  const flex = 1 + f.wilt * 0.35;
  for (let h = 0; h < count; h++) {
    // u > 0.15 only (keep the green throat crisp), weighted by arc length.
    let u = 0.15 + 0.85 * rand();
    for (let k = 0; k < 8; k++) {
      const c = 0.15 + 0.85 * rand();
      if (rand() < tepalWidth(tab, c) / tab.wMax) { u = c; break; }
      u = c;
    }
    const sv = lerp(0.82, 1.0, rand()) * (rand() < 0.5 ? -1 : 1);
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
    // outwardMarginTangent * 0.75 + normal * 0.35 + jitter * 0.25
    const jx = (rand() - 0.5) * 0.5, jy = (rand() - 0.5) * 0.5, jz = (rand() - 0.5) * 0.5;
    const mfx = etx * Math.sign(sv) * 0.75 + nR * 0.35 + jx;
    const mfy = nU * 0.35 + jy;
    const mfz = etz * Math.sign(sv) * 0.75 + nW * 0.35 + jz;
    let dx = basis[0] * mfx + basis[1] * mfy + basis[2] * mfz;
    let dy = basis[3] * mfx + basis[4] * mfy + basis[5] * mfz;
    let dz = basis[6] * mfx + basis[7] * mfy + basis[8] * mfz;
    const dl = Math.hypot(dx, dy, dz) || 1;
    dx /= dl; dy /= dl; dz /= dl;
    const len = lerp(0.035, 0.085, rand()) * f.scale;
    const glow = 0.9 + 0.1 * rand();
    pack.pushFuzz(
      bx, by, bz, bx + dx * len, by + dy * len, bz + dz * len,
      glow, glow * 0.918, glow * 0.961, 0.32 * (0.8 + 0.2 * rand()), 0,
      f.phase, 1, u * flex, Math.abs(sv),
    );
  }
}

/** Smooth protruding stamens + elongated amber anthers + central pistil (Fix 7.2). */
function pushStamensAndPistil(pack: ScenePacker, rand: Rand, f: FlowerSpec, basis: Float32Array): void {
  for (let i = 0; i < 6; i++) {
    const psi = i * Math.PI / 3 + Math.PI / 6 + (rand() - 0.5) * 0.15;
    const erx = Math.sin(psi), erz = Math.cos(psi);
    const etx = Math.cos(psi), etz = -Math.sin(psi);
    const L = 0.38 + rand() * 0.08;
    // Filament: dense overlapping 1.8-2.2 px soft splats arching out of the throat.
    for (let k = 0; k < f.stamenFil; k++) {
      const s = (k + rand()) / f.stamenFil;
      const gamma = 0.25 + 1.35 * Math.pow(s, 1.3);
      const rr = L * s * Math.sin(gamma) * 0.8 + (rand() - 0.5) * 0.0035;
      const hh = 0.02 + L * s * Math.cos(gamma) + (rand() - 0.5) * 0.0035;
      const ww = (rand() - 0.5) * 0.0035;
      const lx = erx * rr + etx * ww, lyy = hh, lz = erz * rr + etz * ww;
      const wx = basis[0] * lx + basis[1] * lyy + basis[2] * lz;
      const wy = basis[3] * lx + basis[4] * lyy + basis[5] * lz;
      const wz = basis[6] * lx + basis[7] * lyy + basis[8] * lz;
      const pmix = smoothstep(0.35, 1, s);
      pack.pushSurf(
        f.x + wx * f.scale, f.y + wy * f.scale, f.z + wz * f.scale,
        lerp(0.74, 1.0, pmix), lerp(0.95, 1.0, pmix), lerp(0.32, 0.94, pmix),
        0.85 + 0.15 * rand(), f.phase, 1, 0.55 + 0.45 * s, 0,
        lerp(0.0038, 0.0045, rand()), 1, rand(), ORGANS.STAMEN,
        0, 1, 0, 0.1,
      );
    }
    // Anther: plump elongated tilted oval, warm cinnamon-rust -> golden-amber.
    const g1 = 0.25 + 1.35;
    const aDirR = Math.sin(g1) * 0.8, aDirY = Math.cos(g1);
    const tipR = L * Math.sin(g1) * 0.8, tipH = 0.02 + L * Math.cos(g1);
    for (let k = 0; k < f.stamenAnth; k++) {
      const q = rand() - 0.5;
      const jx = (rand() - 0.5) * 0.036, jy = (rand() - 0.5) * 0.024, jz2 = (rand() - 0.5) * 0.028;
      const rr = tipR + aDirR * q * 0.085 + jx;
      const hh = tipH + aDirY * q * 0.085 + jy;
      const ww = jz2;
      const lx = erx * rr + etx * ww, lyy = hh, lz = erz * rr + etz * ww;
      const wx = basis[0] * lx + basis[1] * lyy + basis[2] * lz;
      const wy = basis[3] * lx + basis[4] * lyy + basis[5] * lz;
      const wz = basis[6] * lx + basis[7] * lyy + basis[8] * lz;
      const rt = rand();
      const j = 0.85 + rand() * 0.3;
      pack.pushSurf(
        f.x + wx * f.scale, f.y + wy * f.scale, f.z + wz * f.scale,
        lerp(0.431, 0.769, rt) * j, lerp(0.125, 0.353, rt) * j, lerp(0.031, 0.094, rt) * j,
        0.7 + 0.15 * rand(), f.phase, 1, 1, 0,
        lerp(0.0041, 0.0056, rand()), 1, rand(), ORGANS.STAMEN,
        0, 1, 0, 0.12,
      );
    }
  }
  // Central pistil with pale lime-blush stigma.
  const nP = f.pistilSplats;
  for (let k = 0; k < nP; k++) {
    const isStigma = k > nP * 0.8 && rand() < 0.8;
    const s = isStigma ? 0.86 + rand() * 0.14 : rand();
    const hh = 0.02 + s * 0.50;
    const rr = isStigma ? (rand() - 0.5) * 0.024 : Math.pow(s, 2) * 0.016;
    const ww = isStigma ? (rand() - 0.5) * 0.024 : (rand() - 0.5) * 0.006;
    const lx = rr, lyy = hh, lz = ww;
    const wx = basis[0] * lx + basis[1] * lyy + basis[2] * lz;
    const wy = basis[3] * lx + basis[4] * lyy + basis[5] * lz;
    const wz = basis[6] * lx + basis[7] * lyy + basis[8] * lz;
    const j = 0.9 + rand() * 0.2;
    pack.pushSurf(
      f.x + wx * f.scale, f.y + wy * f.scale, f.z + wz * f.scale,
      (isStigma ? 0.92 : 0.76) * j, (isStigma ? 0.90 : 0.90) * j, (isStigma ? 0.70 : 0.52) * j,
      0.85 + 0.15 * rand(), f.phase, 1, 0.45 + 0.5 * s, 0,
      lerp(0.0034, 0.0041, rand()), 1, rand(), ORGANS.STYLE,
      0, 1, 0, isStigma ? 0.35 : 0.08,
    );
  }
}

/**
 * Pointed teardrop closed bud (Fix 7.1): elongated vertically ribbed ovoid,
 * R(u) = 0.11 sin(pi u^0.68)^0.75 (1 + 0.10 cos(6 theta)), height 0.42,
 * sharp upward point at u = 1. Olive base -> chartreuse-lime tip, blush ribs.
 */
function pushBud(pack: ScenePacker, rand: Rand): void {
  axisBasis(BASIS, BUD.ax, BUD.ay, BUD.az);
  const b = BASIS;
  // Radius profile table + finite-difference slope for analytic normals.
  const N = 48;
  const R = new Float32Array(N + 1);
  for (let i = 0; i <= N; i++) R[i] = 0.11 * Math.pow(Math.sin(Math.PI * Math.pow(i / N, 0.68)), 0.75);
  const H = 0.42;
  for (let k = 0; k < BUD_SPLATS; k++) {
    const u = rand() < 0.5 ? 1 - Math.pow(rand(), 1.7) : rand(); // tip emphasis
    const iu = Math.min(N - 1e-6, u * N) | 0;
    const fu = u * N - iu;
    const rBase = R[iu] + (R[iu + 1] - R[iu]) * fu;
    const drdu = (R[Math.min(N, iu + 1)] - R[Math.max(0, iu - 1)]) / (2 / N);
    const th = rand() * Math.PI * 2;
    const rib = 1 + 0.10 * Math.cos(6 * th);
    const rr = rBase * rib + (rand() - 0.5) * 0.004 * (1 - 0.6 * u);
    const ct = Math.cos(th), st = Math.sin(th);
    const px = rr * ct, py = (u - 0.5) * H, pz = rr * st;
    // Outward normal: dP/du x dP/dtheta = (H cos t, -dR/du, H sin t) (rib term ignored).
    let nx = H * ct, ny = -drdu, nz = H * st;
    const lx = px, ly = py, lz = pz;
    const wx = b[0] * lx + b[1] * ly + b[2] * lz;
    const wy = b[3] * lx + b[4] * ly + b[5] * lz;
    const wz = b[6] * lx + b[7] * ly + b[8] * lz;
    const nwx = b[0] * nx + b[1] * ny + b[2] * nz;
    const nwy = b[3] * nx + b[4] * ny + b[5] * nz;
    const nwz = b[6] * nx + b[7] * ny + b[8] * nz;
    const nnl = Math.hypot(nwx, nwy, nwz) || 1;
    const shade = 0.55 + 0.45 * Math.max(0, (nwx / nnl) * LX + (nwy / nnl) * LY + (nwz / nnl) * LZ);
    // Deep olive base -> luminous chartreuse-lime tip; faint blush along the 6 ribs.
    const tc = smoothstep(0.15, 0.9, u);
    let cr = lerp(0.165, 0.722, tc);
    let cg = lerp(0.290, 0.910, tc);
    let cb2 = lerp(0.071, 0.220, tc);
    const rb = Math.pow(Math.abs(Math.cos(3 * th)), 6) * 0.22 * smoothstep(0.3, 0.8, u);
    cr = lerp(cr, 0.949, rb); cg = lerp(cg, 0.722, rb); cb2 = lerp(cb2, 0.784, rb);
    const j = 0.9 + rand() * 0.2;
    cr *= shade * j; cg *= shade * j; cb2 *= shade * j;
    const soft = rand() < 0.7;
    pack.pushSurf(
      BUD.x + wx * BUD.scale, BUD.y + wy * BUD.scale, BUD.z + wz * BUD.scale,
      cr, cg, cb2, soft ? 0.6 + 0.12 * rand() : 0.95,
      BUD.phase, 1, u, 0,
      soft ? lerp(0.0056, 0.0070, rand()) : lerp(0.0024, 0.0037, rand()),
      soft ? 1 : 0, rand(), ORGANS.BUD_SCALE,
      nwx / nnl, nwy / nnl, nwz / nnl, 0.05,
    );
  }
}

interface StemGeo { pts: Float32Array; frames: Float32Array; phase: number; }

function buildStemGeo(rand: Rand, f: FlowerSpec, droop: boolean): StemGeo {
  const p0x = f.x * 0.16 + (rand() - 0.5) * 0.08, p0y = -0.95 + (rand() - 0.5) * 0.06, p0z = f.z * 0.16 + (rand() - 0.5) * 0.08;
  const p3x = f.x, p3y = f.y - 0.01, p3z = f.z;
  let p1x = lerp(p0x, p3x, 0.30) + (rand() - 0.5) * 0.16, p1y = p0y + 0.40, p1z = lerp(p0z, p3z, 0.30) + (rand() - 0.5) * 0.16;
  let p2x = lerp(p0x, p3x, 0.68) + (rand() - 0.5) * 0.18, p2y = p3y - 0.30, p2z = lerp(p0z, p3z, 0.68) + (rand() - 0.5) * 0.18;
  if (droop) { p1y += 0.10; p1x -= 0.06; p2y += 0.34; p2x -= 0.04; p2z += 0.03; }
  const pts = new Float32Array(STEM_STEPS * 3);
  for (let i = 0; i < STEM_STEPS; i++) {
    bezier3(B3, p0x, p0y, p0z, p1x, p1y, p1z, p2x, p2y, p2z, p3x, p3y, p3z, i / (STEM_STEPS - 1));
    pts[i * 3] = B3[0]; pts[i * 3 + 1] = B3[1]; pts[i * 3 + 2] = B3[2];
  }
  const frames = new Float32Array((STEM_STEPS - 1) * 9);
  bishopFrames(frames, pts, STEM_STEPS);
  return { pts, frames, phase: f.phase };
}

/** Stochastic stem sampling with soft overlapping gaussian splats (no ring stripes). */
function pushStem(pack: ScenePacker, rand: Rand, g: StemGeo): void {
  const nSeg = STEM_STEPS - 1;
  for (let k = 0; k < STEM_SPLATS; k++) {
    const t = rand();
    const fi = Math.min(nSeg - 1e-6, t * nSeg);
    const i = fi | 0;
    const ft = fi - i;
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
    // Thin delicate stalk with organic wobble.
    const r = lerp(0.026, 0.020, t) * (0.85 + 0.3 * rand()) + 0.0008 * Math.sin(t * 17 + 3);
    const th = rand() * Math.PI * 2;
    const cx = Math.cos(th), sxn = Math.sin(th);
    const px = sx + (nx * cx + bx * sxn) * r, py = sy + (ny * cx + by * sxn) * r, pz = sz + (nz * cx + bz * sxn) * r;
    const nwx = nx * cx + bx * sxn, nwy = ny * cx + by * sxn, nwz = nz * cx + bz * sxn;
    sampleStemColor(rand, t, COL);
    // Directional shading + subtle camera-facing tubular highlight.
    const shade = (0.55 + 0.45 * Math.max(0, nwx * LX + nwy * LY + nwz * LZ)) * (0.9 + 0.3 * Math.max(0, nwz));
    pack.pushSurf(
      px, py, pz, COL[0] * shade, COL[1] * shade, COL[2] * shade,
      0.62 + 0.13 * rand(),
      g.phase, t, 0, 0,
      lerp(0.0056, 0.0078, rand()), 1, rand(), ORGANS.STEM,
      nwx, nwy, nwz, 0.05,
    );
  }
}

function pushLeaf(pack: ScenePacker, rand: Rand, ls: LeafSpec, g: StemGeo, splats: number, fuzz: number): void {
  const iA = Math.round(ls.t * (STEM_STEPS - 1));
  const ax = g.pts[iA * 3], ay = g.pts[iA * 3 + 1], az = g.pts[iA * 3 + 2];
  const ox = Math.sin(ls.psi), oz = Math.cos(ls.psi);
  const ex = Math.cos(ls.psi), ez = -Math.sin(ls.psi);
  const shape: TepalShape = {
    len: ls.len * (0.92 + rand() * 0.16), wMax: ls.w * (0.9 + rand() * 0.2),
    theta0: ls.th0 + (rand() - 0.5) * 0.12, alpha: ls.al + (rand() - 0.5) * 0.2,
    cup: ls.w * 0.34, ruffle: 0.008, phase: rand() * Math.PI * 2,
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
    const nnx = npx / nl, nny = npy / nl, nnz = npz / nl;
    const shade = 0.55 + 0.45 * Math.max(0, nnx * LX + nny * LY + nnz * LZ);
    pack.pushSurf(
      px, py, pz, COL[0] * shade, COL[1] * shade, COL[2] * shade,
      0.62 + 0.13 * rand(),
      g.phase, ls.t, u * 0.75, av,
      lerp(0.0056, 0.0078, rand()), 1, rand(), ORGANS.LEAF,
      nnx, nny, nnz, COL[4],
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
    let dx = ox * P[3] + ex * nrz + ex * Math.sign(sv) * 0.75;
    let dy = nry + 0.1;
    let dz = oz * P[3] + ez * nrz + ez * Math.sign(sv) * 0.75;
    const dl = Math.hypot(dx, dy, dz) || 1;
    const len = 0.02 + 0.025 * rand();
    pack.pushFuzz(
      bx2, by2, bz2, bx2 + dx / dl * len, by2 + dy / dl * len, bz2 + dz / dl * len,
      0.72, 0.82, 0.62, 0.3 * (0.8 + 0.4 * rand()), 0,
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
      const beta = (outer ? 0.12 : 0.04) + (rand() - 0.5) * 0.06;
      const base = outer ? f.outerShape : f.innerShape;
      const shape: TepalShape = {
        len: base.len * (1 + (rand() - 0.5) * 0.08),
        wMax: base.wMax * (1 + (rand() - 0.5) * 0.06),
        theta0: base.theta0 + (rand() - 0.5) * 0.05,
        alpha: base.alpha * (1 + (rand() - 0.5) * 0.06),
        cup: base.cup,
        ruffle: base.ruffle * (1 + (rand() - 0.5) * 0.2),
        phase: rand() * Math.PI * 2,
      };
      const tab = buildTepalTable(shape);
      pushTepalSplats(pack, rand, f, BASIS, tab, beta, psi, outer ? f.outerSplats : f.innerSplats);
      emitTepalFuzz(pack, rand, f, BASIS, tab, beta, psi,
        (f.wilt > 0.5 ? FUZZ_WILTED : FUZZ_PRIMARY));
    }
    pushStamensAndPistil(pack, rand, f, BASIS);
  }

  // Pointed teardrop bud tucked between the upper two blooms.
  pushBud(pack, rand);

  // Stems: stochastic soft organic fibers.
  const geos: StemGeo[] = [];
  for (let i = 0; i < FLOWERS.length; i++) {
    const g = buildStemGeo(rand, FLOWERS[i], FLOWERS[i].wilt > 0.5);
    geos.push(g);
    pushStem(pack, rand, g);
  }
  // Bud stem: slender, from the base cluster up to the bud.
  {
    const budFake: FlowerSpec = {
      x: BUD.x, y: BUD.y, z: BUD.z, ax: 0, ay: 1, az: 0, scale: 1, phase: BUD.phase,
      wilt: 0, green: 0, frost: 0, outerShape: OUTER_SHAPE, innerShape: INNER_SHAPE,
      outerSplats: 0, innerSplats: 0, stamenFil: 0, stamenAnth: 0, pistilSplats: 0,
    };
    const g = buildStemGeo(rand, budFake, false);
    geos.push(g);
    pushStem(pack, rand, g);
  }

  // Leaves absorb the remaining SURF budget exactly (broad blades, low/outer).
  const surfRem = BUDGETS.SURF - pack.surfCount;
  const perLeaf = Math.floor(surfRem / LEAVES.length);
  const surfExtra = surfRem - perLeaf * LEAVES.length;
  for (let i = 0; i < LEAVES.length; i++) {
    pushLeaf(pack, rand, LEAVES[i], geos[LEAVES[i].stem],
      perLeaf + (i < surfExtra ? 1 : 0), FUZZ_LEAF);
  }
}
