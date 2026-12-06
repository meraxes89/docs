/**
 * Canvas lifecycle, pointer parallax, frame governor wiring, tab-visibility
 * pause, context-loss recovery and a clean no-WebGL2 static fallback.
 * The render loop is strictly zero-GC: one preallocated FrameState object,
 * preallocated scalars, no string/array allocation inside requestAnimationFrame.
 */

import { BUDGETS, type FrameState, type PackedScene } from '../core/contracts';
import { Governor, TIERS } from './governor';
import { Telemetry, type TelemetrySource } from './telemetry';
import { WebGL2Renderer } from '../renderer/webgl2.ts';

const q = new URLSearchParams(location.search);
const numParam = (name: string): number | null => {
  const v = q.get(name);
  if (v === null) return null;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
};

const SEED = (numParam('seed') ?? 42) >>> 0;
const DEBUG = q.get('debug') === '1';
const WIND = Math.max(0, numParam('wind') ?? 1);
const BLOOM_ON = (numParam('bloom') ?? 1) !== 0;
const DPR_PARAM = numParam('dpr');
const TIER_PARAM = numParam('tier');

const canvas = document.getElementById('stage') as HTMLCanvasElement;
const loading = document.getElementById('loading') as HTMLDivElement;

function showFallback(msg?: string): void {
  const el = document.getElementById('fallback') as HTMLDivElement;
  if (msg) {
    const p = document.createElement('p');
    p.textContent = msg;
    el.firstElementChild?.appendChild(p);
  }
  el.classList.add('show');
  loading.style.display = 'none';
  if (DEBUG) console.error('[flower] fallback:', msg ?? 'WebGL2 unavailable');
}

const gl = canvas.getContext('webgl2', {
  alpha: false, depth: false, stencil: false, antialias: false,
  powerPreference: 'high-performance',
}) as WebGL2RenderingContext | null;

if (!gl) {
  showFallback();
} else {
  const isMobile = window.matchMedia('(pointer: coarse)').matches;
  const gov = new Governor();
  if (TIER_PARAM !== null && TIER_PARAM >= 0 && TIER_PARAM <= 2) gov.freezeAt(TIER_PARAM | 0);

  let renderer: WebGL2Renderer | null = null;
  let scene: PackedScene | null = null;
  let raf = 0;
  let last = 0;
  let time = 0;
  let ctxLost = false;
  let prevTier = gov.tier;
  let effDpr = 1;

  // Shared, preallocated render state (mutated in place — zero GC).
  const S: FrameState = {
    time: 0, pointerX: 0, pointerY: 0, wind: WIND,
    surfCount: 0, fuzzVerts: 0, connVerts: 0, bloomOn: BLOOM_ON,
  };
  let tpx = 0, tpy = 0, px = 0, py = 0;

  const tel = new Telemetry(DEBUG, {
    ewmaMs: (): number => gov.ewma,
    activeTier: (): number => gov.tier,
    effectiveDpr: (): number => effDpr,
    workerBuildMs: (): number => scene?.workerBuildMs ?? 0,
    drawnSplats: (): number => S.surfCount,
    drawnFilaments: (): number => S.connVerts >> 1,
  } satisfies TelemetrySource);

  const computeDpr = (): number => {
    const dev = window.devicePixelRatio || 1;
    const cap = DPR_PARAM ?? (isMobile ? 1.5 : 2.0);
    return Math.min(dev, cap, TIERS[gov.tier].dprCap);
  };

  const applyDpr = (): void => {
    if (!renderer) return;
    effDpr = computeDpr();
    renderer.resize(window.innerWidth, window.innerHeight, effDpr);
  };

  const onPointer = (e: PointerEvent): void => {
    tpx = (e.clientX / window.innerWidth) * 2 - 1;
    tpy = (e.clientY / window.innerHeight) * 2 - 1;
  };
  window.addEventListener('pointermove', onPointer, { passive: true });

  window.addEventListener('resize', (): void => applyDpr(), { passive: true });

  canvas.addEventListener('webglcontextlost', (e: Event): void => {
    e.preventDefault();
    ctxLost = true;
  });
  canvas.addEventListener('webglcontextrestored', (): void => {
    if (renderer) renderer.rebuild();
    ctxLost = false;
    last = performance.now();
  });

  document.addEventListener('visibilitychange', (): void => {
    if (document.hidden) {
      if (raf !== 0) cancelAnimationFrame(raf);
      raf = 0;
    } else if (raf === 0 && renderer) {
      last = performance.now();
      raf = requestAnimationFrame(loop);
    }
  });

  function loop(now: number): void {
    raf = requestAnimationFrame(loop);
    let dt = now - last;
    last = now;
    if (dt < 0) dt = 0;
    else if (dt > 50) dt = 50; // clamp (spec: dt <= 0.05 s, hidden pauses ignored)
    if (ctxLost || !renderer || !scene) return;
    time = (time + dt / 1000) % (Math.PI * 2 * 1000); // uTime wrapped modulo 2*pi*1000

    const k = Math.min(1, dt * 0.006); // damped parallax ease
    px += (tpx - px) * k;
    py += (tpy - py) * k;

    gov.update(dt);
    const tc = TIERS[gov.tier];
    S.surfCount = (scene.surfCount * tc.surfFrac) | 0;
    S.fuzzVerts = ((scene.fuzzCount * tc.fuzzFrac) | 0) & ~1;
    S.connVerts = ((scene.connCount * tc.connFrac) | 0) & ~1;
    S.bloomOn = BLOOM_ON && tc.bloom;
    if (gov.tier !== prevTier) {
      prevTier = gov.tier;
      applyDpr();
    }

    S.time = time;
    S.pointerX = px;
    S.pointerY = py;
    tel.sample(dt);
    renderer.render(S);
  }

  const init = (packed: PackedScene): void => {
    scene = packed;
    try {
      renderer = new WebGL2Renderer(canvas, gl, packed);
    } catch (err) {
      showFallback(`renderer init failed: ${String(err)}`);
      return;
    }
    applyDpr();
    loading.style.opacity = '0';
    setTimeout((): void => loading.remove(), 700);
    last = performance.now();
    raf = requestAnimationFrame(loop);
  };

  try {
    const worker = new Worker(new URL('../pipeline/worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<PackedScene>): void => {
      init(e.data);
      worker.terminate();
    };
    worker.onerror = (): void => showFallback('geometry worker failed to start');
    worker.postMessage({
      seed: SEED,
      surfBudget: BUDGETS.SURF,
      fuzzBudget: BUDGETS.FUZZ,
      connBudget: BUDGETS.CONN,
    });
  } catch (err) {
    showFallback(`worker unavailable: ${String(err)}`);
  }
}
