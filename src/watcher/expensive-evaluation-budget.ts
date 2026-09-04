/**
 * ExpensiveEvaluationBudget — bounds how many EXPENSIVE deal evaluations
 * (factual persistence's own already-unconditional work aside: the AI-
 * eligibility check, the real DeepSeek DealVerifier call, persisting its
 * verdict, and — when VERIFIED — the deal-row lookup/upsert/reason-patch
 * chain) one watcher invocation is allowed to START. Separate from, and
 * layered UNDER, DetailInspectionBudget (detail-inspection-budget.ts):
 * that budget bounds the CPU-heavy detail-page FETCH+EXTRACT step; this one
 * bounds what happens AFTER a fetched candidate clears the deterministic
 * cheap-deal filter — a materially different, much more EXTERNAL-SUBREQUEST-
 * heavy unit of work (subrequest-exhaustion hardening follow-up).
 *
 * Production hit Cloudflare's own "Too many subrequests by single Worker
 * invocation" limit after roughly 3 of these full chains in one tick. Each
 * chain's own worst-case Supabase/DeepSeek subrequest count, audited
 * directly against the code it drives:
 *
 *   persistNormalizedListingObservation (src/ingestion/observe-listing.ts):
 *     loadMarketplaceIds 1 + loadCategoryIds 1 + resolveMerchantId 1 (typical;
 *     up to 3 for a brand-new merchant) + persistListing 2 (typical existing-
 *     listing select+update; up to 4 for a brand-new product) + insertPriceHistory
 *     0-1                                                            ~6, up to ~10
 *   loadListingAiVerificationById (AI eligibility)                          1
 *   DealVerifier.verify() (DeepSeek)                                        1
 *   saveListingAiVerification                                               1
 *   findExistingDeal + upsertQualifyingDeal + patchDealReason (2 queries)   ~4
 *                                                                   ---------
 *                                                          worst case ~13-14
 *
 * MAX_EXPENSIVE_DEAL_EVALUATIONS_PER_TICK is deliberately small (2, not 1 —
 * "do not blindly lower everything to 1" — and not the prior effectively-
 * unbounded-up-to-6 either): two full worst-case chains (~28) plus the
 * OTHER scheduled-invocation baseline work this same tick still has to do
 * (watch-page checks, the independent website-deal-verification pass,
 * runDueSources, monitoring, social — see cloudflare-scheduled-handler.ts's
 * own execution order) comfortably fits under a conservative 50-subrequest
 * ceiling, the strictest limit Cloudflare enforces on any Workers plan,
 * without starving any of those later passes the way the unbounded prior
 * behavior did. See src/deals/website-candidate.ts's own use (the exact
 * point where an eligible-to-call-AI candidate is deferred instead once
 * this budget is exhausted, BEFORE DeepSeek is ever called) and
 * src/operations/scheduler/config.ts's MAX_WEBSITE_DEAL_VERIFICATIONS_PER_TICK
 * (coordinated down for the same reason).
 *
 * Pure in-memory counter, no database — identical shape to
 * DetailInspectionBudget on purpose (this codebase's own established
 * "small, shared, per-invocation counter" pattern).
 */

export const MAX_EXPENSIVE_DEAL_EVALUATIONS_PER_TICK = 2;

export interface ExpensiveEvaluationBudget {
  readonly used: number;
  readonly remaining: number;
  /** True if one more expensive evaluation (AI call + its persistence + possible deal-row work) would still fit. Never mutates state. */
  canEvaluate(): boolean;
  /** Reserves capacity for one expensive evaluation — called immediately before DealVerifier.verify(), never after. */
  recordEvaluation(): void;
}

class ExpensiveEvaluationBudgetTracker implements ExpensiveEvaluationBudget {
  private spent = 0;

  constructor(private readonly max: number) {}

  get used(): number {
    return this.spent;
  }

  get remaining(): number {
    return Math.max(0, this.max - this.spent);
  }

  canEvaluate(): boolean {
    return this.spent < this.max;
  }

  recordEvaluation(): void {
    this.spent += 1;
  }
}

export function createExpensiveEvaluationBudget(max: number = MAX_EXPENSIVE_DEAL_EVALUATIONS_PER_TICK): ExpensiveEvaluationBudget {
  return new ExpensiveEvaluationBudgetTracker(max);
}
