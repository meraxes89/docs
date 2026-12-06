/**
 * Bouquet assembly: 3 primary stargazer lilies, 1 wilted drooping lily, 1 opening
 * bud, 5 Bishop-framed stems and sweeping lanceolate leaves (spec sections 2 & 5).
 * All random draws come from the seeded PRNG => deterministic output.
 */

import { bezier3, bishopFrames, eulerBasis, lerp, smoothstep } from '../core/math';
import { buildTepalTable, sampleTepalUV, tepalPoint, tepalWidth, type TepalShape, type TepalTable } from './tepal';
import { sampleLeafColor, sampleStemColor, sampleTepalColor, type PigmentOpts } from './pigmentation';
import { ScenePacker } from '../pipeline/packer';
import { BUDGETS, ORGANS } from '../core/contracts';
import type { Rand } from '../core/prng';

interface FlowerSpec {
  x: number; y: number; z: number;
  yaw: number; pitch: number; roll: number;
  scale: number;
  phase: number;
  wilt: number;
  green: number;
  frost: number;
  tepal: TepalShape;
  tepalSplats: number;
  stamenSplats: number;
  styleSplats: number;
  fuzzPerTepal: number;
  stamenFuzz: number;
  organ: number;
}

// --- Exact SURF budget arithmetic (spec 5.1) ------------------------------
// 3 x (6*1710 + 6*240 + 300) = 36000  | wilted 6*1300+6*150+300 = 9000
// bud 6*500 = 3000 | stems 5*720 = 3600 | leaves absorb the remainder = 8400.
const PRIMARY_TEPAL = 1710, PRIMARY_STAMEN = 240, STYLE = 300;
const WILTED_TEPAL = 1300, WILTED_STAMEN = 150;
const BUD_TEPAL = 500;
const STEM_STEPS = 72, STEM_RING = 10;

// --- FUZZ budget: leaves absorb the remainder ----------------------------
const FUZZ_PRIMARY = 400, FUZZ_WILTED = 230, FUZZ_BUD = 60, FUZZ_STEM = 80, FUZZ_STAMEN = 30;
const LEAF_COUNT = 7;

const PRIMARY_SHAPE: TepalShape = { len: 0.50, wMax: 0.102, theta0: 0.58, alpha: 1.42, cup: 0.024, ruffle: 0.014, phase: 0 };
const WILTED_SHAPE: TepalShape = { len: 0.46, wMax: 0.100, theta0: 0.62, alpha: 1.30, cup: 0.016, ruffle: 0.016, phase: 0 };
const BUD_SHAPE: TepalShape = { len: 0.27, wMax: 0.048, theta0: 0.16, alpha: 0.62, cup: 0.012, ruffle: 0.004, phase: 0 };

/** Balanced, slightly asymmetric diagonal/triangular cluster. */
const FLOWERS: FlowerSpec[] = [
  { x: 0.04, y: 1.78, z: 0.10, yaw: 0.15, pitch: -0.20, roll: 0.05, scale: 1.08, phase: 0.13, wilt: 0, green: 0, frost: 1.0, tepal: PRIMARY_SHAPE, tepalSplats: PRIMARY_TEPAL, stamenSplats: PRIMARY_STAMEN, styleSplats: STYLE, fuzzPerTepal: FUZZ_PRIMARY, stamenFuzz: FUZZ_STAMEN, organ: ORGANS.TEPAL },
  { x: -0.50, y: 1.34, z: -0.14, yaw: -0.55, pitch: 0.05, roll: -0.10, scale: 1.02, phase: 0.47, wilt: 0, green: 0, frost: 1.0, tepal: PRIMARY_SHAPE, tepalSplats: PRIMARY_TEPAL, stamenSplats: PRIMARY_STAMEN, styleSplats: STYLE, fuzzPerTepal: FUZZ_PRIMARY, stamenFuzz: FUZZ_STAMEN, organ: ORGANS.TEPAL },
  { x: 0.46, y: 1.30, z: -0.24, yaw: 0.62, pitch: 0.12, roll: 0.12, scale: 0.98, phase: 0.83, wilt: 0, green: 0, frost: 1.0, tepal: PRIMARY_SHAPE, tepalSplats: PRIMARY_TEPAL, stamenSplats: PRIMARY_STAMEN, styleSplats: STYLE, fuzzPerTepal: FUZZ_PRIMARY, stamenFuzz: FUZZ_STAMEN, organ: ORGANS.TEPAL },
  { x: 0.58, y: 1.00, z: 0.20, yaw: 1.05, pitch: 1.25, roll: 0.30, scale: 0.85, phase: 0.29, wilt: 0.85, green: 0, frost: 0.35, tepal: WILTED_SHAPE, tepalSplats: WILTED_TEPAL, stamenSplats: WILTED_STAMEN, styleSplats: STYLE, fuzzPerTepal: FUZZ_WILTED, stamenFuzz: FUZZ_STAMEN, organ: ORGANS.TEPAL },
  { x: -0.38, y: 1.96, z: -0.06, yaw: -0.30, pitch: -0.26, roll: 0.10, scale: 0.68, phase: 0.66, wilt: 0, green: 0.95, frost: 0.3, tepal: BUD_SHAPE, tepalSplats: BUD_TEPAL, stamenSplats: 0, styleSplats: 0, fuzzPerTepal: FUZZ_BUD, stamenFuzz: 0, organ: ORGANS.BUD_SCALE },
];

interface LeafSpec { stem: number; t: number; psi: number; len: number; w: number; th0: number; al: number; roll: number; }

const LEAVES: LeafSpec[] = [
  { stem: 0, t: 0.30, psi: 2.40, len: 0.66, w: 0.090, th0: 0.85, al: 1.05, roll: -0.10 },
  { stem: 1, t: 0.26, psi: 3.60, len: 0.72, w: 0.095, th0: 0.90, al: 1.10, roll: 0.12 },
  { stem: 1, t: 0.50, psi: 4.50, len: 0.50, w: 0.076, th0: 0.75, al: 1.25, roll: -0.18 },
  { stem: 2, t: 0.30, psi: 0.60, len: 0.64, w: 0.090, th0: 0.88, al: 1.08, roll: 0.15 },
  { stem: 2, t: 0.52, psi: 5.50, len: 0.46, w: 0.074, th0: 0.72, al: 1.30, roll: 0.08 },
  { stem: 3, t: 0.26, psi: 1.40, len: 0.60, w: 0.085, th0: 0.95, al: 0.95, roll: -0.06 },
  { stem: 4, t: 0.34, psi: 5.70, len: 0.44, w: 0.071, th0: 0.70, al: 1.15, roll: 0.10 },
];

// Shared scratch (worker-side, not render-loop): [x,y,z, nx,ny,nz, W]
const P = new Float32Array(7);
const UV = new Float32Array(2);
const COL = new Float32Array(5);
const B3 = new Float32Array(3);

function pushTepalSplats(pack: ScenePacker, rand: Rand, f: FlowerSpec, basis: Float32Array,
  tab: TepalTable, beta: number, psi: number): void {
  const opts: PigmentOpts = { wilt: f.wilt, greenShift: f.green, frostDamp: f.frost };
  const cb = Math.cos(beta), sb = Math.sin(beta);
  // Tepal frame in flower-local space: arch plane spans (e_r, up); width spans e_t.
  // Each tepal fans around the flower axis by its azimuth psi.
  const erx = Math.sin(psi), erz = Math.cos(psi);
  const etx = Math.cos(psi), etz = -Math.sin(psi);
  const flex = 1 + f.wilt * 0.35;
  for (let k = 0; k < f.tepalSplats; k++) {
    sampleTepalUV(tab, rand, UV);
    const u = UV[0], v = UV[1], av = Math.abs(v);
    tepalPoint(tab, u, v, P, 0);
    // Tilt the arch plane outward about the tangential axis, then fan by azimuth.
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
    const size = (0.0095 + COL[4] * 0.0040) * (0.85 + 0.30 * rand()) * (f.organ === ORGANS.BUD_SCALE ? 0.80 : 1);
    const rim = COL[4] + Math.max(0, av - 0.75) * 0.6;
    pack.pushSurf(
      f.x + wx * f.scale, f.y + wy * f.scale, f.z + wz * f.scale,
      COL[0], COL[1], COL[2], COL[3],
      f.phase, 1, u * flex, av,
      size, 0.35 + rand() * 0.3, rand(), f.organ,
      nwx / nl, nwy / nl, nwz / nl, rim,
    );
  }
  // --- Feathery rim fuzz: micro-hairs extruded along normal + tangential margin.
  for (let h = 0; h < f.fuzzPerTepal; h++) {
    let u = rand();
    for (let k = 0; k < 8; k++) {
      const c = rand();
      if (rand() < tepalWidth(tab, c) / tab.wMax) { u = c; break; }
      u = c;
    }
    const sv = (0.92 + 0.08 * rand()) * (rand() < 0.5 ? -1 : 1);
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
    const nfx = nR * erx + nW * etx + etx * Math.sign(sv) * 0.45;
    const nfy = nU + 0.10;
    const nfz = nR * erz + nW * etz + etz * Math.sign(sv) * 0.45;
    let dx = basis[0] * nfx + basis[1] * nfy + basis[2] * nfz;
    let dy = basis[3] * nfx + basis[4] * nfy + basis[5] * nfz;
    let dz = basis[6] * nfx + basis[7] * nfy + basis[8] * nfz;
    const dl = Math.hypot(dx, dy, dz) || 1;
    dx /= dl; dy /= dl; dz /= dl;
    const len = (0.008 + 0.026 * u) * (0.5 + 0.6 * rand()) * f.scale;
    const glow = 0.72 + 0.14 * rand();
    pack.pushFuzz(
      bx, by, bz, bx + dx * len, by + dy * len, bz + dz * len,
      glow, glow * 0.93, glow * 0.96, 0.10 + 0.06 * rand(), 0,
      f.phase, 1, u * flex, Math.abs(sv),
    );
  }
}

function pushStamensAndStyle(pack: ScenePacker, rand: Rand, f: FlowerSpec, basis: Float32Array): void {
  if (f.stamenSplats <= 0) return;
  const L = 0.24, nFil = Math.round(f.stamenSplats * 0.80);
  for (let i = 0; i < 6; i++) {
    const psi = i * Math.PI / 3 + Math.PI / 6 + (rand() - 0.5) * 0.15;
    const erx = Math.sin(psi), erz = Math.cos(psi);
    const etx = Math.cos(psi), etz = -Math.sin(psi);
    // Filament: arc rising then bending outward.
    for (let k = 0; k < nFil; k++) {
      const s = (k + rand()) / nFil;
      const gamma = 0.35 + 1.15 * Math.pow(s, 1.25);
      const rr = L * s * Math.sin(gamma) * 0.85 + (rand() - 0.5) * 0.0035;
      const hh = 0.03 + L * s * Math.cos(gamma) + (rand() - 0.5) * 0.0035;
      const ww = (rand() - 0.5) * 0.0035;
      const lx = erx * rr + etx * ww, lyy = hh, lz = erz * rr + etz * ww;
      const wx = basis[0] * lx + basis[1] * lyy + basis[2] * lz;
      const wy = basis[3] * lx + basis[4] * lyy + basis[5] * lz;
      const wz = basis[6] * lx + basis[7] * lyy + basis[8] * lz;
      const pmix = smoothstep(0.55, 1, s);
      pack.pushSurf(
        f.x + wx * f.scale, f.y + wy * f.scale, f.z + wz * f.scale,
        lerp(0.52, 0.66, pmix) * (0.9 + rand() * 0.2),
        lerp(0.58, 0.44, pmix) * (0.9 + rand() * 0.2),
        lerp(0.36, 0.50, pmix) * (0.9 + rand() * 0.2),
        0.9, f.phase, 1, 0.55 + 0.45 * s, 0,
        0.0045, 0.5, rand(), ORGANS.STAMEN,
        0, 1, 0, 0.1,
      );
    }
    // Anther: rusty capsule at the filament tip, brighter pollen speckles.
    const g1 = 0.35 + 1.15;
    const aDirR = Math.sin(g1) * 0.85, aDirY = Math.cos(g1);
    const tipR = L * Math.sin(g1) * 0.85, tipH = 0.03 + L * Math.cos(g1);
    const nAnth = f.stamenSplats - nFil;
    for (let k = 0; k < nAnth; k++) {
      const q = rand() - 0.5;
      const jx = (rand() - 0.5) * 0.013, jy = (rand() - 0.5) * 0.013, jz2 = (rand() - 0.5) * 0.013;
      const rr = tipR + aDirR * q * 0.048 + jx;
      const hh = tipH + aDirY * q * 0.048 + jy;
      const ww = jz2;
      const lx = erx * rr + etx * ww, lyy = hh, lz = erz * rr + etz * ww;
      const wx = basis[0] * lx + basis[1] * lyy + basis[2] * lz;
      const wy = basis[3] * lx + basis[4] * lyy + basis[5] * lz;
      const wz = basis[6] * lx + basis[7] * lyy + basis[8] * lz;
      const pollen = rand() < 0.15;
      const j = 0.85 + rand() * 0.3;
      pack.pushSurf(
        f.x + wx * f.scale, f.y + wy * f.scale, f.z + wz * f.scale,
        (pollen ? 0.55 : 0.42) * j, (pollen ? 0.26 : 0.15) * j, (pollen ? 0.06 : 0.045) * j,
        0.96, f.phase, 1, 1, 0,
        0.0038, 0.55, rand(), ORGANS.STAMEN,
        0, 1, 0, pollen ? 0.16 : 0.05,
      );
    }
    // Stamen micro-fuzz.
    for (let h = 0; h < f.stamenFuzz; h++) {
      const s = 0.15 + 0.8 * rand();
      const gamma = 0.35 + 1.15 * Math.pow(s, 1.25);
      const rr = L * s * Math.sin(gamma) * 0.85;
      const hh = 0.03 + L * s * Math.cos(gamma);
      const lx = erx * rr, lz = erz * rr;
      const bx = f.x + (basis[0] * lx + basis[1] * hh + basis[2] * lz) * f.scale;
      const by = f.y + (basis[3] * lx + basis[4] * hh + basis[5] * lz) * f.scale;
      const bz = f.z + (basis[6] * lx + basis[7] * hh + basis[8] * lz) * f.scale;
      pack.pushFuzz(
        bx, by, bz,
        bx + (rand() - 0.5) * 0.024, by + (rand() - 0.5) * 0.018 + 0.006, bz + (rand() - 0.5) * 0.024,
        0.92, 0.95, 0.85, 0.26, 0,
        f.phase, 1, 0.55 + 0.45 * s, 0,
      );
    }
  }
  // Style + stigma (subtle green column, magenta stigma).
  const nStyle = f.styleSplats;
  for (let k = 0; k < nStyle; k++) {
    const isStigma = k > nStyle * 0.62 && rand() < 0.75;
    const s = isStigma ? 0.86 + rand() * 0.14 : rand();
    const hh = 0.02 + s * 0.24;
    const rr = isStigma ? (rand() - 0.5) * 0.026 : Math.pow(s, 2) * 0.014;
    const ww = isStigma ? (rand() - 0.5) * 0.026 : (rand() - 0.5) * 0.006;
    const lx = rr, lyy = hh, lz = ww;
    const wx = basis[0] * lx + basis[1] * lyy + basis[2] * lz;
    const wy = basis[3] * lx + basis[4] * lyy + basis[5] * lz;
    const wz = basis[6] * lx + basis[7] * lyy + basis[8] * lz;
    const j = 0.9 + rand() * 0.2;
    pack.pushSurf(
      f.x + wx * f.scale, f.y + wy * f.scale, f.z + wz * f.scale,
      (isStigma ? 0.52 : 0.52) * j, (isStigma ? 0.11 : 0.66) * j, (isStigma ? 0.28 : 0.44) * j,
      0.95, f.phase, 1, 0.45 + 0.5 * s, 0,
      isStigma ? 0.0070 : 0.0056, 0.5, rand(), ORGANS.STYLE,
      0, 1, 0, isStigma ? 0.4 : 0.1,
    );
  }
}

interface StemGeo { pts: Float32Array; frames: Float32Array; phase: number; }

function buildStemGeo(rand: Rand, f: FlowerSpec, droop: boolean): StemGeo {
  const p0x = f.x * 0.30 + (rand() - 0.5) * 0.08, p0y = 0.02, p0z = f.z * 0.30 + (rand() - 0.5) * 0.08;
  const p3x = f.x, p3y = f.y - 0.01, p3z = f.z;
  let p1x = lerp(p0x, p3x, 0.32) + (rand() - 0.5) * 0.22, p1y = p0y + 0.42, p1z = lerp(p0z, p3z, 0.32) + (rand() - 0.5) * 0.22;
  let p2x = lerp(p0x, p3x, 0.68) + (rand() - 0.5) * 0.26, p2y = p3y - 0.40, p2z = lerp(p0z, p3z, 0.68) + (rand() - 0.5) * 0.26;
  if (droop) { p1y += 0.14; p1x -= 0.08; p2y += 0.42; p2x -= 0.05; p2z += 0.04; }
  const pts = new Float32Array(STEM_STEPS * 3);
  for (let i = 0; i < STEM_STEPS; i++) {
    bezier3(B3, p0x, p0y, p0z, p1x, p1y, p1z, p2x, p2y, p2z, p3x, p3y, p3z, i / (STEM_STEPS - 1));
    pts[i * 3] = B3[0]; pts[i * 3 + 1] = B3[1]; pts[i * 3 + 2] = B3[2];
  }
  const frames = new Float32Array((STEM_STEPS - 1) * 9);
  bishopFrames(frames, pts, STEM_STEPS);
  return { pts, frames, phase: f.phase };
}

function pushStem(pack: ScenePacker, rand: Rand, g: StemGeo): void {
  for (let i = 0; i < STEM_STEPS - 1; i++) {
    const t = i / (STEM_STEPS - 1);
    const o = i * 9;
    const tx = g.pts[i * 3], ty = g.pts[i * 3 + 1], tz = g.pts[i * 3 + 2];
    const nx = g.frames[o + 3], ny = g.frames[o + 4], nz = g.frames[o + 5];
    const bx = g.frames[o + 6], by = g.frames[o + 7], bz = g.frames[o + 8];
    const r = 0.0165 * (1 - 0.40 * t) + 0.0012 * Math.sin(i * 1.7);
    for (let j = 0; j < STEM_RING; j++) {
      const th = (j / STEM_RING) * Math.PI * 2 + i * 0.12;
      const cx = Math.cos(th), sx = Math.sin(th);
      sampleStemColor(rand, t, COL);
      // Interpolate along the spine to dissolve the discrete ring banding.
      const jt = (rand() - 0.5) / (STEM_STEPS - 1);
      const px = tx + (g.pts[(i + 1) * 3] - tx) * (jt * (STEM_STEPS - 1));
      const py = ty + (g.pts[(i + 1) * 3 + 1] - ty) * (jt * (STEM_STEPS - 1));
      const pz = tz + (g.pts[(i + 1) * 3 + 2] - tz) * (jt * (STEM_STEPS - 1));
      pack.pushSurf(
        px + (nx * cx + bx * sx) * r, py + (ny * cx + by * sx) * r, pz + (nz * cx + bz * sx) * r,
        COL[0], COL[1], COL[2], COL[3],
        g.phase, t, 0, 0,
        0.0072, 0.5, rand(), ORGANS.STEM,
        nx * cx + bx * sx, ny * cx + by * sx, nz * cx + bz * sx, 0.05,
      );
    }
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
    cup: ls.w * 0.34, ruffle: 0.006, phase: rand() * Math.PI * 2,
  };
  const tab = buildTepalTable(shape);
  const cr = Math.cos(ls.roll), sr = Math.sin(ls.roll);
  for (let k = 0; k < splats; k++) {
    if (rand() < 0.12) { // mild edge bias for luminous leaf contours
      let u = rand();
      for (let q = 0; q < 8; q++) { const c = rand(); if (rand() < tepalWidth(tab, c) / tab.wMax) { u = c; break; } }
      const ev = 1 - Math.pow(rand(), 2.5);
      UV[0] = u; UV[1] = rand() < 0.5 ? -ev : ev;
    } else {
      sampleTepalUV(tab, rand, UV);
    }
    const u = UV[0], v = UV[1], av = Math.abs(v);
    tepalPoint(tab, u, v, P, 0);
    // Roll about the outward axis (twist of the sweeping blade), then compose:
    // world = A + outDir*x + up*ry + widthDir*rz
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
      0.0096 + COL[4] * 0.0035, 0.4 + rand() * 0.25, rand(), ORGANS.LEAF,
      npx / nl, npy / nl, npz / nl, COL[4],
    );
  }
  for (let h = 0; h < fuzz; h++) {
    let u = rand();
    for (let q = 0; q < 8; q++) { const c = rand(); if (rand() < tepalWidth(tab, c) / tab.wMax) { u = c; break; } }
    const sv = (0.9 + 0.1 * rand()) * (rand() < 0.5 ? -1 : 1);
    tepalPoint(tab, u, sv, P, 0);
    const ry = P[1] * cr - P[2] * sr;
    const rz = P[1] * sr + P[2] * cr;
    const bx2 = ax + ox * P[0] + ex * rz;
    const by2 = ay + ry;
    const bz2 = az + oz * P[0] + ez * rz;
    const nry = P[4] * cr - P[5] * sr;
    const nrz = P[4] * sr + P[5] * cr;
    let dx = ox * P[3] + ex * nrz + ex * Math.sign(sv) * 0.4;
    let dy = nry + 0.12;
    let dz = oz * P[3] + ez * nrz + ez * Math.sign(sv) * 0.4;
    const dl = Math.hypot(dx, dy, dz) || 1;
    const len = (0.008 + 0.022 * u) * (0.5 + 0.7 * rand());
    const glow = 0.7 + 0.15 * rand();
    pack.pushFuzz(
      bx2, by2, bz2, bx2 + dx / dl * len, by2 + dy / dl * len, bz2 + dz / dl * len,
      0.88 * glow, 0.95 * glow, 0.82 * glow, 0.10 + 0.05 * rand(), 0,
      g.phase, ls.t, u * 0.75, Math.abs(sv),
    );
  }
}

export function buildBouquet(pack: ScenePacker, rand: Rand): void {
  // Flowers (SURF + rim fuzz + stamen fuzz).
  for (const f of FLOWERS) {
    const basis = eulerBasis(new Float32Array(9), f.yaw, f.pitch, f.roll);
    for (let i = 0; i < 6; i++) {
      const outer = i % 2 === 0;
      const psi = i * Math.PI / 3 + (outer ? 0.10 : -0.08) + (rand() - 0.5) * 0.10;
      const beta = (outer ? 0.13 : 0.04) + (rand() - 0.5) * 0.07;
      const shape: TepalShape = {
        len: f.tepal.len * (1 + (rand() - 0.5) * 0.12),
        wMax: f.tepal.wMax * ((outer ? 1.12 : 0.94) + (rand() - 0.5) * 0.10),
        theta0: f.tepal.theta0 + (rand() - 0.5) * 0.08,
        alpha: f.tepal.alpha * (1 + (rand() - 0.5) * 0.16),
        cup: f.tepal.cup * (1 - f.wilt * 0.45),
        ruffle: f.tepal.ruffle * (1 + f.wilt * 0.6),
        phase: rand() * Math.PI * 2,
      };
      pushTepalSplats(pack, rand, f, basis, buildTepalTable(shape), beta, psi);
    }
    pushStamensAndStyle(pack, rand, f, basis);
  }

  // Stems (Bishop frames, exact ring budget 5 * 720).
  const geos: StemGeo[] = [];
  for (let i = 0; i < FLOWERS.length; i++) {
    const g = buildStemGeo(rand, FLOWERS[i], FLOWERS[i].wilt > 0.5);
    geos.push(g);
    pushStem(pack, rand, g);
  }
  // Stem bristle fuzz.
  for (const g of geos) {
    for (let h = 0; h < FUZZ_STEM; h++) {
      const i = (rand() * (STEM_STEPS - 1)) | 0;
      const t = i / (STEM_STEPS - 1);
      const o = i * 9;
      const th = rand() * Math.PI * 2;
      const r = 0.020 * (1 - 0.40 * t);
      const cx = Math.cos(th), sx = Math.sin(th);
      const nx = g.frames[o + 3] * cx + g.frames[o + 6] * sx;
      const ny = g.frames[o + 4] * cx + g.frames[o + 7] * sx;
      const nz = g.frames[o + 5] * cx + g.frames[o + 8] * sx;
      const bx2 = g.pts[i * 3] + nx * r, by2 = g.pts[i * 3 + 1] + ny * r, bz2 = g.pts[i * 3 + 2] + nz * r;
      const len = 0.010 + rand() * 0.012;
      pack.pushFuzz(
        bx2, by2, bz2, bx2 + nx * len, by2 + ny * len, bz2 + nz * len,
        0.8, 0.9, 0.75, 0.22, 0,
        g.phase, t, 0, 0.3,
      );
    }
  }

  // Leaves absorb the remaining SURF and FUZZ budgets exactly.
  const surfRem = BUDGETS.SURF - pack.surfCount;
  const perLeaf = Math.floor(surfRem / LEAF_COUNT);
  const surfExtra = surfRem - perLeaf * LEAF_COUNT;
  const fuzzRem = BUDGETS.FUZZ - pack.fuzzPairs;
  const perLeafFuzz = Math.floor(fuzzRem / LEAF_COUNT);
  const fuzzExtra = fuzzRem - perLeafFuzz * LEAF_COUNT;
  for (let i = 0; i < LEAF_COUNT; i++) {
    pushLeaf(pack, rand, LEAVES[i], geos[LEAVES[i].stem],
      perLeaf + (i < surfExtra ? 1 : 0),
      perLeafFuzz + (i < fuzzExtra ? 1 : 0));
  }
}
