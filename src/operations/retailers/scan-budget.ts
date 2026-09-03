/**
 * RetailerScanBudget — a small, provider-neutral, in-memory counter shared
 * across ONE scanRetailerForDeals() invocation (discovery + Scout + watch
 * registration). Created fresh every scan (scan.ts) and never persisted —
 * no database, no cross-invocation state, nothing beyond bookkeeping for
 * that one call.
 *
 * Exists purely to make this codebase's OWN loops stop early, well before
 * Cloudflare Workers' own subrequest ceiling (50 on the platform's default
 * Bundled usage model) is ever reached — see MAX_RETAILER_SCAN_SUBREQUESTS'
 * own doc for the exact margin, and scan.ts's own doc for how discovery and
 * Scout each honor it. Deliberately NOT a generic request-accounting
 * framework — counts are approximate/conservative on purpose (real
 * Cloudflare subrequest accounting is not reproduced here), the goal is
 * only to bound this codebase's own loops before the platform's hard limit
 * is even approached.
 */

/**
 * Safe application-level ceiling for ONE scanRetailerForDeals() invocation
 * — deliberately well below Cloudflare's own 50-subrequest limit (the
 * platform's default Bundled usage model), leaving 10 requests of headroom
 * for framework/Supabase/internal overhead this budget does not itself
 * account for (auth/session checks, logging sinks, connection setup, ...).
 * Not chosen as 49/50 — that would leave zero real margin and reduce this
 * budget to "hope we counted every operation perfectly"; 40 leaves a
 * deliberate, meaningful safety margin instead.
 */
export const MAX_RETAILER_SCAN_SUBREQUESTS = 40;

/**
 * Reserved BEFORE discovery starts, so bounded site discovery can never
 * claim the ENTIRE shared budget and starve Scout + watch registration
 * afterward (scan.ts computes discovery's own allowance as
 * `MAX_RETAILER_SCAN_SUBREQUESTS - RESERVED_FOR_SCOUT_AND_PERSISTENCE`,
 * i.e. at most 25 of the 40). Sized to exactly cover Scout's own worst
 * case: MAX_AI_SCOUT_EVIDENCE_FETCHES (12) evidence fetches +
 * RESERVED_FOR_DEEPSEEK_AND_REGISTRATION (3: one DeepSeek call, one bulk
 * watch-target existence read, one bulk upsert) = 15 — see
 * run-retailer-scout.ts's own reservation for that second, inner split.
 */
export const RESERVED_FOR_SCOUT_AND_PERSISTENCE = 15;

export interface RetailerScanBudget {
  readonly maxSubrequests: number;
  readonly used: number;
  readonly remaining: number;
  /** Pure check — true if `count` more operations would still fit without exceeding maxSubrequests. Never mutates state. */
  canConsume(count: number): boolean;
  /**
   * Records `count` operations as spent. Always records the full amount,
   * even past the ceiling — this is bookkeeping for work already decided
   * (or already done), never a gate itself; callers that must STOP before
   * spending check canConsume() first and skip/defer the work instead of
   * calling consume(). `reason` is for logging only.
   */
  consume(count: number, reason: string): void;
}

class RetailerScanBudgetTracker implements RetailerScanBudget {
  private spent = 0;

  constructor(public readonly maxSubrequests: number) {}

  get used(): number {
    return this.spent;
  }

  get remaining(): number {
    return Math.max(0, this.maxSubrequests - this.spent);
  }

  canConsume(count: number): boolean {
    return this.spent + count <= this.maxSubrequests;
  }

  consume(count: number, reason: string): void {
    if (count <= 0) {
      return;
    }

    this.spent += count;

    if (this.spent > this.maxSubrequests) {
      console.warn(
        `[retailer-scan-budget] exceeded ${this.maxSubrequests}-subrequest budget (now at ${this.spent}) after: ${reason}`
      );
    }
  }
}

export function createRetailerScanBudget(maxSubrequests: number = MAX_RETAILER_SCAN_SUBREQUESTS): RetailerScanBudget {
  return new RetailerScanBudgetTracker(maxSubrequests);
}
