/**
 * DetailInspectionBudget — bounds how many product DETAIL PAGE fetch+
 * extract operations one watcher invocation (one runDueDealWatchPages()
 * tick, spanning up to MAX_WATCH_PAGES_PER_TICK due watch targets) is
 * allowed to perform. Pure in-memory counter, no database — mirrors
 * src/operations/retailers/scan-budget.ts's own "small, shared,
 * per-invocation counter" shape.
 *
 * Production repeatedly reported "Exceeded CPU Limit" on scheduled watcher
 * ticks. The worst-case per-tick shape was never actually bounded overall:
 * MAX_WATCH_PAGES_PER_TICK (3) targets, each independently allowed up to
 * MAX_NEW_PRODUCTS_PER_WATCH_CHECK (10) delta inspections PLUS
 * MAX_DEAL_PRODUCT_RECHECKS_PER_TICK (3) periodic rechecks — up to 39
 * product-detail fetch+extract passes in one invocation, each one doing
 * several regex/JSON.parse operations over a 500-700KB+ document. This
 * budget is the GLOBAL ceiling across the WHOLE tick, checked before every
 * individual inspection (see process-watch-target.ts's own use), so the
 * codebase stops itself gracefully well before Cloudflare's own CPU limit
 * terminates the Worker mid-tick.
 */

export const MAX_PRODUCT_DETAIL_INSPECTIONS_PER_TICK = 6;

export interface DetailInspectionBudget {
  readonly used: number;
  readonly remaining: number;
  /** True if one more detail-page inspection would still fit. Never mutates state. */
  canInspect(): boolean;
  /**
   * Scarce-capacity refinement follow-up: true if one more detail-page
   * inspection AND its likely-following expensive DealVerifier evaluation
   * would BOTH still fit — the pre-detail headroom check
   * process-watch-target.ts uses for a candidate that is NOT a known future
   * AI cooldown (i.e. one that could plausibly reach DealVerifier this same
   * tick). The plain, LOCAL tracker below (no visibility into whole-
   * invocation subrequest capacity) treats this identically to
   * canInspect() — only the scheduled-budget-AWARE composed variant
   * (run-due-deal-watch-pages.ts's withScheduledDetailReservation) actually
   * requires the extra expensive-evaluation headroom. Never mutates state.
   */
  canInspectActionable(): boolean;
  /** Records that one inspection was performed (or about to be) — called immediately before inspectCandidateProductPage. */
  recordInspection(): void;
}

class DetailInspectionBudgetTracker implements DetailInspectionBudget {
  private spent = 0;

  constructor(private readonly max: number) {}

  get used(): number {
    return this.spent;
  }

  get remaining(): number {
    return Math.max(0, this.max - this.spent);
  }

  canInspect(): boolean {
    return this.spent < this.max;
  }

  canInspectActionable(): boolean {
    return this.canInspect();
  }

  recordInspection(): void {
    this.spent += 1;
  }
}

export function createDetailInspectionBudget(max: number = MAX_PRODUCT_DETAIL_INSPECTIONS_PER_TICK): DetailInspectionBudget {
  return new DetailInspectionBudgetTracker(max);
}
