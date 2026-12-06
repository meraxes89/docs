/** Frozen contracts shared by the worker (geometry) and main thread (renderer). */

export interface SceneSpec {
  /** PRNG seed. Same seed => byte-identical bouquet. */
  seed: number;
  surfBudget: number;
  fuzzBudget: number;
  connBudget: number;
}

export interface PackedScene {
  /** Interleaved vertex buffers, 32B/24B/32B per vertex per the frozen layouts. */
  surf: ArrayBuffer;
  fuzz: ArrayBuffer;
  conn: ArrayBuffer;
  surfCount: number;
  fuzzCount: number;
  connCount: number;
  workerBuildMs: number;
}

/** Per-frame render state — one preallocated instance, mutated in place (zero-GC). */
export interface FrameState {
  time: number;
  pointerX: number;
  pointerY: number;
  wind: number;
  surfCount: number;
  fuzzVerts: number;
  connVerts: number;
  bloomOn: boolean;
}

export interface IBotanicalRenderer {
  render(s: FrameState): void;
  resize(cssW: number, cssH: number, dpr: number): void;
  dispose(): void;
}

/* ---------- Frozen binary vertex layouts (see spec section 6) ---------- */

export const SURF_STRIDE = 32; // bytes per splat
export const FUZZ_STRIDE = 24; // bytes per hair vertex
export const CONN_STRIDE = 32; // bytes per thread vertex

/** aSplat.x stores world-space diameter / SPLAT_SIZE_SCALE as unorm8. */
export const SPLAT_SIZE_SCALE = 0.024;

/** aSway unorm16 encoding bounds. */
export const SWAY_U16 = 65535;

/** Organ type ids packed in aSplat.w (as unorm8, (id + 0.5) / ORGAN_COUNT). */
export const ORGANS = Object.freeze({
  TEPAL: 0, STEM: 1, LEAF: 2, STAMEN: 3, BUD_SCALE: 4, STYLE: 5,
});
export const ORGAN_COUNT = 6;

/** Geometry budgets (v3 polish: plush two-scale velvet, zero pinholes). */
export const BUDGETS = Object.freeze({
  SURF: 430000,
  FUZZ: 35000,
  CONN: 6000,
});

/** Gossamer Y-slice height. */
export const BIN_HEIGHT = 0.022;
