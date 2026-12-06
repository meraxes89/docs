/**
 * Gossamer silk web (v2 calibration): flat CSR counting-sort Y-binning
 * (bh = 0.022) with the INVERTED horizontal-span filter — threads are only
 * accepted when they bridge far across the black void between petals and
 * adjacent blooms (dx >= 0.25, d <= 1.35). Endpoints copy (pos, swayMeta)
 * verbatim from parent SURF records so the shared evalSway chunk deforms
 * petals, fuzz and silk in exact lockstep.
 */

import { ScenePacker } from '../pipeline/packer';
import { BIN_HEIGHT, ORGANS } from '../core/contracts';
import type { Rand } from '../core/prng';

export function buildFilaments(pack: ScenePacker, rand: Rand, budget: number): number {
  const n = pack.surfCount;
  if (n < 2) return 0;
  const f32 = pack.surfF32;
  const stride = 8; // 32B / 4

  // --- Pass 0: Y extent.
  let yMin = Infinity, yMax = -Infinity;
  for (let i = 0; i < n; i++) {
    const y = f32[i * stride + 1];
    if (y < yMin) yMin = y;
    if (y > yMax) yMax = y;
  }
  const nb = Math.max(1, Math.ceil((yMax - yMin) / BIN_HEIGHT) + 1);

  // --- Pass 1: count samples per Y-slice k = ((y - yMin) / bh) | 0.
  const binOf = new Uint16Array(n);
  const binCounts = new Uint32Array(nb);
  const inv = 1 / BIN_HEIGHT;
  for (let i = 0; i < n; i++) {
    let k = ((f32[i * stride + 1] - yMin) * inv) | 0;
    if (k >= nb) k = nb - 1;
    binOf[i] = k;
    binCounts[k]++;
  }

  // --- Pass 2: exclusive prefix sum -> binOffsets, then scatter.
  const binOffsets = new Uint32Array(nb + 1);
  for (let k = 0; k < nb; k++) binOffsets[k + 1] = binOffsets[k] + binCounts[k];
  const cursor = binOffsets.slice(0, nb);
  const sortedIndices = new Uint32Array(n);
  for (let i = 0; i < n; i++) sortedIndices[cursor[binOf[i]]++] = i;

  // --- Pairing loop: made < budget && guard < 500000.
  let made = 0, guard = 0;
  const maxD2 = 1.35 * 1.35, minX = 0.25, maxDY = 0.010;
  while (made < budget && guard < 500000) {
    guard++;
    // Sample a from bloom margins only (tepal / bud scale) — the silk bridges
    // cleanly across blooms and the bud, never anchored on foliage.
    const a = (rand() * n) | 0;
    const orgA = pack.organAt(a);
    if (orgA !== ORGANS.TEPAL && orgA !== ORGANS.BUD_SCALE) continue;
    if (pack.edgeAt(a) < 0.6) continue;
    let k = binOf[a];
    if (rand() >= 0.8) { // b from bin[k +/- 1] with 20% probability
      k += rand() < 0.5 ? -1 : 1;
      if (k < 0 || k >= nb) continue;
    }
    const s = binOffsets[k], e = binOffsets[k + 1];
    if (e - s < 2) continue;
    const b = sortedIndices[s + ((rand() * (e - s)) | 0)];
    if (b === a) continue;
    if (pack.organAt(b) !== ORGANS.TEPAL && pack.organAt(b) !== ORGANS.BUD_SCALE) continue;
    if (pack.edgeAt(b) < 0.6) continue; // bridge margins, not interior faces
    const ax = f32[a * stride], ay = f32[a * stride + 1], az = f32[a * stride + 2];
    const bx = f32[b * stride], by = f32[b * stride + 1], bz = f32[b * stride + 2];
    // Inverted filter: ONLY long horizontal bridging threads — dx >= 0.25, d <= 1.35,
    // nearly parallel (|dy| <= 10 px) so each Y-track reads as one crisp strand.
    const dx = Math.abs(ax - bx);
    if (dx < minX) continue;
    if (Math.abs(ay - by) > maxDY) continue;
    const ddx = ax - bx, ddy = ay - by, ddz = az - bz;
    const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
    if (d2 > maxD2) continue;
    pack.pushConnPair(a, b, Math.sqrt(d2), rand);
    made++;
  }
  return made;
}
