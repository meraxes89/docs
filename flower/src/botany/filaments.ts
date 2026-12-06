/**
 * Gossamer silk web: flat CSR counting-sort Y-binning (zero Map/GC spikes)
 * followed by the bounded pairing loop (spec 5.4). Endpoints copy
 * (pos, swayMeta) verbatim from parent SURF records so the shared
 * evalSway chunk deforms petals, fuzz and silk in exact lockstep.
 */

import { ScenePacker } from '../pipeline/packer';
import { BIN_HEIGHT } from '../core/contracts';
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

  // --- Pairing loop: made < budget && guard < 200000.
  let made = 0, guard = 0;
  const maxD2 = 1.25 * 1.25, minD2 = 0.03 * 0.03, maxX = 0.28;
  while (made < budget && guard < 200000) {
    guard++;
    const a = (rand() * n) | 0;
    let k = binOf[a];
    if (rand() < 0.25) { // slight diagonal tension from adjacent bins
      k += rand() < 0.5 ? -1 : 1;
      if (k < 0 || k >= nb) continue;
    }
    const s = binOffsets[k], e = binOffsets[k + 1];
    if (e - s < 2) continue;
    const b = sortedIndices[s + ((rand() * (e - s)) | 0)];
    if (b === a) continue;
    // Silk spans petals/leaves/blooms; pure stem-to-stem pairs read as clutter.
    if (pack.organAt(a) === 1 && pack.organAt(b) === 1) continue;
    const ax = f32[a * stride], ay = f32[a * stride + 1], az = f32[a * stride + 2];
    const bx = f32[b * stride], by = f32[b * stride + 1], bz = f32[b * stride + 2];
    if (Math.abs(ax - bx) >= maxX) continue;
    const dx = ax - bx, dy = ay - by, dz = az - bz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < minD2 || d2 > maxD2) continue;
    pack.pushConnPair(a, b, Math.sqrt(d2), rand);
    made++;
  }
  return made;
}
