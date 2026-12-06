/** Web Worker entrypoint: builds the entire procedural scene off the main
 *  thread and returns Transferable ArrayBuffers (zero-copy, spec section 3). */

import { mulberry32 } from '../core/prng';
import { ScenePacker } from './packer';
import { buildBouquet } from '../botany/organs';
import { buildFilaments } from '../botany/filaments';
import { type PackedScene, type SceneSpec } from '../core/contracts';

const ctx = self as unknown as Worker;

ctx.onmessage = (e: MessageEvent<SceneSpec>): void => {
  const spec = e.data;
  const t0 = performance.now();
  const rand = mulberry32(spec.seed >>> 0);
  const pack = new ScenePacker(spec.surfBudget, spec.fuzzBudget, spec.connBudget);
  buildBouquet(pack, rand);
  const made = buildFilaments(pack, rand, Math.min(spec.connBudget, pack.maxConn));
  pack.shuffleAll(rand);
  const scene: PackedScene = {
    surf: pack.surfBuffer,
    fuzz: pack.fuzzBuffer,
    conn: pack.connBuffer,
    surfCount: pack.surfCount,
    fuzzCount: pack.fuzzPairs * 2,
    connCount: made * 2,
    workerBuildMs: performance.now() - t0,
  };
  ctx.postMessage(scene, [scene.surf, scene.fuzz, scene.conn]);
};

export {};
