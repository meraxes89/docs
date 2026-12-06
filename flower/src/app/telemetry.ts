/**
 * Zero-overhead forensics HUD (?debug=1). When the query param is absent,
 * sample() early-returns and no DOM/interval machinery is ever created.
 * The HUD refreshes on its own interval, never inside requestAnimationFrame.
 */

export interface TelemetrySource {
  ewmaMs(): number;
  activeTier(): number;
  effectiveDpr(): number;
  workerBuildMs(): number;
  drawnSplats(): number;
  drawnFilaments(): number;
}

const RING = 240;

export class Telemetry {
  private readonly enabled: boolean;
  private readonly ring = new Float32Array(RING);
  private idx = 0;
  private n = 0;
  private frames = 0;
  private frameAcc = 0;
  private interval: ReturnType<typeof setInterval> | null = null;
  private el: HTMLDivElement | null = null;
  private readonly scratch = new Float32Array(RING);
  private readonly src: TelemetrySource;

  constructor(enabled: boolean, src: TelemetrySource) {
    this.enabled = enabled;
    this.src = src;
    if (enabled) {
      this.el = document.createElement('div');
      this.el.style.cssText =
        'position:fixed;top:8px;left:8px;z-index:10;pointer-events:none;' +
        'font:11px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;' +
        'color:#9ff3c8;background:rgba(2,1,6,.62);padding:7px 10px;border-radius:6px;' +
        'white-space:pre;border:1px solid rgba(159,243,200,.18)';
      document.body.appendChild(this.el);
      this.interval = setInterval((): void => this.refresh(), 250);
    }
  }

  sample(dtMs: number): void {
    if (!this.enabled) return;
    this.ring[this.idx] = dtMs;
    this.idx = (this.idx + 1) % RING;
    if (this.n < RING) this.n++;
    this.frames++;
    this.frameAcc += dtMs;
  }

  private refresh(): void {
    if (!this.el) return;
    const fps = this.frameAcc > 0 ? (this.frames * 1000) / this.frameAcc : 0;
    this.frames = 0; this.frameAcc = 0;
    // P95 over the preallocated ring, sorted into a scratch copy.
    const used = this.n || 1;
    const s = this.scratch;
    s.set(this.ring.subarray(0, used));
    // Sort only the used window — the scratch tail holds stale/zero data.
    s.subarray(0, used).sort();
    const p95 = s[Math.min(used - 1, Math.floor(used * 0.95))];
    const q = this.src;
    this.el.textContent =
      `fps            ${fps.toFixed(1)}\n` +
      `frameTime p95  ${p95.toFixed(2)} ms (ewma ${q.ewmaMs().toFixed(2)} ms)\n` +
      `activeTier      ${q.activeTier()}\n` +
      `effectiveDpr   ${q.effectiveDpr().toFixed(2)}\n` +
      `workerBuildMs  ${q.workerBuildMs().toFixed(1)}\n` +
      `drawnSplats    ${q.drawnSplats()}\n` +
      `drawnThreads   ${q.drawnFilaments()}`;
  }

  dispose(): void {
    if (this.interval !== null) clearInterval(this.interval);
    this.el?.remove();
  }
}
