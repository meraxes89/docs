/**
 * Packs SURF (32B), FUZZ (24B), CONN (32B) interleaved vertex buffers
 * (spec section 6) and performs the deterministic Fisher-Yates pre-shuffle
 * (spec 5.5) that enables zero-cost prefix-slice quality scaling.
 */

import { SPLAT_SIZE_SCALE, SURF_STRIDE, FUZZ_STRIDE, CONN_STRIDE, ORGAN_COUNT, SWAY_U16 } from '../core/contracts';
import { clamp } from '../core/math';
import type { Rand } from '../core/prng';

const u16 = (x: number): number => Math.round(clamp(x, 0, 1) * SWAY_U16);

export class ScenePacker {
  readonly maxSurf: number;
  readonly maxFuzz: number; // hair pairs
  readonly maxConn: number; // thread pairs

  readonly surfBuffer: ArrayBuffer;
  readonly fuzzBuffer: ArrayBuffer;
  readonly connBuffer: ArrayBuffer;

  readonly surfF32: Float32Array;
  private readonly surfU8: Uint8Array;
  private readonly surfI8: Int8Array;
  private readonly surfDV: DataView;

  private readonly fuzzU8: Uint8Array;
  private readonly fuzzDV: DataView;

  private readonly connU8: Uint8Array;
  private readonly connDV: DataView;

  surfCount = 0;
  fuzzPairs = 0;
  connPairs = 0;

  private readonly tmp = new Uint8Array(CONN_STRIDE * 2);

  constructor(maxSurf: number, maxFuzz: number, maxConn: number) {
    this.maxSurf = maxSurf; this.maxFuzz = maxFuzz; this.maxConn = maxConn;
    this.surfBuffer = new ArrayBuffer(maxSurf * SURF_STRIDE);
    this.fuzzBuffer = new ArrayBuffer(maxFuzz * 2 * FUZZ_STRIDE);
    this.connBuffer = new ArrayBuffer(maxConn * 2 * CONN_STRIDE);
    this.surfF32 = new Float32Array(this.surfBuffer);
    this.surfU8 = new Uint8Array(this.surfBuffer);
    this.surfI8 = new Int8Array(this.surfBuffer);
    this.surfDV = new DataView(this.surfBuffer);
    this.fuzzU8 = new Uint8Array(this.fuzzBuffer);
    this.fuzzDV = new DataView(this.fuzzBuffer);
    this.connU8 = new Uint8Array(this.connBuffer);
    this.connDV = new DataView(this.connBuffer);
  }

  /** Colors are stored premultiplied (spec 6, SURF aColor). */
  pushSurf(x: number, y: number, z: number, r: number, g: number, b: number, a: number,
    flowerPhase: number, stemH: number, tip: number, edge: number,
    pointSize: number, softness: number, shimmer: number, organ: number,
    nx: number, ny: number, nz: number, rimGlow: number): void {
    if (this.surfCount >= this.maxSurf) return;
    const i = this.surfCount++;
    const fo = i * (SURF_STRIDE / 4), bo = i * SURF_STRIDE;
    this.surfF32[fo] = x; this.surfF32[fo + 1] = y; this.surfF32[fo + 2] = z;
    const u = this.surfU8, dv = this.surfDV;
    u[bo + 12] = clamp(r * a, 0, 1) * 255;
    u[bo + 13] = clamp(g * a, 0, 1) * 255;
    u[bo + 14] = clamp(b * a, 0, 1) * 255;
    u[bo + 15] = clamp(a, 0, 1) * 255;
    dv.setUint16(bo + 16, u16(flowerPhase));
    dv.setUint16(bo + 18, u16(stemH));
    dv.setUint16(bo + 20, u16(tip));
    dv.setUint16(bo + 22, u16(edge));
    u[bo + 24] = clamp(pointSize / SPLAT_SIZE_SCALE, 0, 1) * 255;
    u[bo + 25] = clamp(softness, 0, 1) * 255;
    u[bo + 26] = clamp(shimmer, 0, 1) * 255;
    u[bo + 27] = ((organ + 0.5) / ORGAN_COUNT) * 255;
    this.surfI8[bo + 28] = clamp(nx, -1, 1) * 127;
    this.surfI8[bo + 29] = clamp(ny, -1, 1) * 127;
    this.surfI8[bo + 30] = clamp(nz, -1, 1) * 127;
    this.surfI8[bo + 31] = clamp(rimGlow, 0, 1) * 127;
  }

  /** One rim micro-hair: base + tip vertices, tip alpha faded by caller. Straight RGBA (shader premultiplies). */
  pushFuzz(bx: number, by: number, bz: number, tx: number, ty: number, tz: number,
    r: number, g: number, b: number, a0: number, a1: number,
    flowerPhase: number, stemH: number, tip: number, edge: number): void {
    if (this.fuzzPairs >= this.maxFuzz) return;
    const p = this.fuzzPairs++;
    const dv = this.fuzzDV, u = this.fuzzU8;
    for (let vtx = 0; vtx < 2; vtx++) {
      const o = (p * 2 + vtx) * FUZZ_STRIDE;
      if (vtx === 0) {
        dv.setFloat32(o, bx, true); dv.setFloat32(o + 4, by, true); dv.setFloat32(o + 8, bz, true);
        u[o + 12] = clamp(r, 0, 1) * 255; u[o + 13] = clamp(g, 0, 1) * 255; u[o + 14] = clamp(b, 0, 1) * 255; u[o + 15] = clamp(a0, 0, 1) * 255;
      } else {
        dv.setFloat32(o, tx, true); dv.setFloat32(o + 4, ty, true); dv.setFloat32(o + 8, tz, true);
        u[o + 12] = clamp(r, 0, 1) * 255; u[o + 13] = clamp(g, 0, 1) * 255; u[o + 14] = clamp(b, 0, 1) * 255; u[o + 15] = clamp(a1, 0, 1) * 255;
      }
      dv.setUint16(o + 16, u16(flowerPhase));
      dv.setUint16(o + 18, u16(stemH));
      dv.setUint16(o + 20, u16(tip));
      dv.setUint16(o + 22, u16(edge));
    }
  }

  /**
   * One gossamer filament between SURF records a and b: (pos, swayMeta) copied
   * verbatim from the parent splats (guarantees lockstep deformation),
   * silver-pink distance-attenuated color + thread metadata.
   */
  pushConnPair(aIdx: number, bIdx: number, dist: number, rand: Rand): void {
    if (this.connPairs >= this.maxConn) return;
    const p = this.connPairs++;
    const su = this.surfU8, cu = this.connU8, sdv = this.surfDV, cdv = this.connDV;
    // Luminous silvery-white with a hint of rose (v3 Fix 6): g = 0.72 + 0.28 rand.
    const g = 0.72 + 0.28 * rand();
    const cr = g;
    const cg = g * 0.95;
    const cb = g * 0.93;
    // Bridging-bright within the spec's 0.11-0.18 band: long spans between
    // adjacent blooms glow brightest, short crossings stay faint.
    const alpha = clamp(0.11 + 0.07 * dist / 1.35, 0.11, 0.18) * (0.85 + 0.15 * rand());
    const sag = 0.25 + 0.75 * rand();
    const shimmer = rand();
    const lenN = clamp(dist / 1.35, 0, 1);
    const crB = clamp(cr, 0, 1) * 255, cgB = clamp(cg, 0, 1) * 255, cbB = clamp(cb, 0, 1) * 255, aB = clamp(alpha, 0, 1) * 255;
    for (let vtx = 0; vtx < 2; vtx++) {
      const src = ((vtx === 0 ? aIdx : bIdx) * SURF_STRIDE) | 0;
      const o = (p * 2 + vtx) * CONN_STRIDE;
      // aPos (bytes 0-11) verbatim.
      cu[o] = su[src]; cu[o + 1] = su[src + 1]; cu[o + 2] = su[src + 2];
      cu[o + 3] = su[src + 3]; cu[o + 4] = su[src + 4]; cu[o + 5] = su[src + 5];
      cu[o + 6] = su[src + 6]; cu[o + 7] = su[src + 7]; cu[o + 8] = su[src + 8];
      cu[o + 9] = su[src + 9]; cu[o + 10] = su[src + 10]; cu[o + 11] = su[src + 11];
      // Own thread color.
      cu[o + 12] = crB; cu[o + 13] = cgB; cu[o + 14] = cbB; cu[o + 15] = aB;
      // aSway (bytes 16-23) verbatim.
      cdv.setUint16(o + 16, sdv.getUint16(src + 16, true), true);
      cdv.setUint16(o + 18, sdv.getUint16(src + 18, true), true);
      cdv.setUint16(o + 20, sdv.getUint16(src + 20, true), true);
      cdv.setUint16(o + 22, sdv.getUint16(src + 22, true), true);
      // aThreadMeta: endpointT, sagAmount, shimmerPhase, lengthNorm.
      cdv.setUint16(o + 24, vtx === 0 ? 0 : SWAY_U16, true);
      cdv.setUint16(o + 26, u16(sag), true);
      cdv.setUint16(o + 28, u16(shimmer), true);
      cdv.setUint16(o + 30, u16(lenN), true);
    }
  }

  /** Organ type id of SURF record i (ORGANS.STEM etc.), for web pairing heuristics. */
  organAt(i: number): number {
    return Math.round((this.surfU8[i * SURF_STRIDE + 27] / 255) * ORGAN_COUNT - 0.5);
  }

  /** swayMeta edgeFactor (w) of SURF record i, normalized [0,1]. */
  edgeAt(i: number): number {
    return this.surfDV.getUint16(i * SURF_STRIDE + 22, true) / SWAY_U16;
  }

  private swapRange(buf: Uint8Array, i: number, j: number, stride: number): void {
    const a = i * stride, b = j * stride, t = this.tmp;
    for (let k = 0; k < stride; k++) t[k] = buf[a + k];
    for (let k = 0; k < stride; k++) buf[a + k] = buf[b + k];
    for (let k = 0; k < stride; k++) buf[b + k] = t[k];
  }

  /** Deterministic Fisher-Yates pre-shuffle: splats by 1 vertex, lines by 2-vertex pairs. */
  shuffleAll(rand: Rand): void {
    const u = this.surfU8;
    for (let i = this.surfCount - 1; i > 0; i--) {
      const j = (rand() * (i + 1)) | 0;
      if (i !== j) this.swapRange(u, i, j, SURF_STRIDE);
    }
    const f = this.fuzzU8;
    for (let i = this.fuzzPairs - 1; i > 0; i--) {
      const j = (rand() * (i + 1)) | 0;
      if (i !== j) this.swapRange(f, i, j, FUZZ_STRIDE * 2);
    }
    const c = this.connU8;
    for (let i = this.connPairs - 1; i > 0; i--) {
      const j = (rand() * (i + 1)) | 0;
      if (i !== j) this.swapRange(c, i, j, CONN_STRIDE * 2);
    }
  }
}
