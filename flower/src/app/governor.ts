/**
 * 3-Tier Frame Governor: rolling 30-frame EWMA of frame delta with 2s
 * escalation and 5s hysteresis, driving zero-cost prefix-slice draw counts
 * (Fisher-Yates pre-shuffle makes any prefix a uniform random subset).
 */

export interface TierCounts {
  surfFrac: number;
  fuzzFrac: number;
  connFrac: number;
  bloom: boolean;
  dprCap: number;
}

export const TIERS: readonly TierCounts[] = [
  { surfFrac: 0.40, fuzzFrac: 0.40, connFrac: 0.50, bloom: false, dprCap: 1.0 }, // Tier 0
  { surfFrac: 0.65, fuzzFrac: 0.65, connFrac: 0.70, bloom: true, dprCap: 1.5 },  // Tier 1
  { surfFrac: 1.00, fuzzFrac: 1.00, connFrac: 1.00, bloom: true, dprCap: 2.0 },  // Tier 2
];

const EWMA_ALPHA = 2 / 31; // ~30-frame window

export class Governor {
  tier = 2;
  ewma = 16.6;
  /** When true (?tier=N), the governor is frozen at the URL-requested tier. */
  frozen = false;
  private slowMs = 0;
  private fastMs = 0;
  private sinceChange = 0;

  update(dtMs: number): void {
    if (this.frozen) return;
    this.ewma += (dtMs - this.ewma) * EWMA_ALPHA;
    this.sinceChange += dtMs;
    const bad = this.ewma > 18.5;
    const worse = this.ewma > 20.0;
    const good = this.ewma < 15.0;
    this.slowMs = worse || (bad && this.tier === 2) ? this.slowMs + dtMs : Math.max(0, this.slowMs - dtMs * 0.5);
    this.fastMs = good ? this.fastMs + dtMs : 0;
    if (this.sinceChange < 5000) return; // hysteresis
    if (this.tier === 2 && bad && this.slowMs > 2000) { this.tier = 1; this.reset(); }
    else if (this.tier === 1 && worse && this.slowMs > 2000) { this.tier = 0; this.reset(); }
    else if (this.tier < 2 && this.fastMs > 2000) { this.tier++; this.reset(); }
  }

  private reset(): void {
    this.slowMs = 0; this.fastMs = 0; this.sinceChange = 0;
  }

  freezeAt(tier: number): void {
    this.tier = tier;
    this.frozen = true;
  }
}
