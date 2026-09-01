/**
 * Merchandising priority — a small, PURE, currently-UNWIRED concept
 * (task section 9's own explicit scope: "do NOT wire a major ranking
 * redesign yet"). No database, no side effects, not called from any live
 * code path today — /deals and /admin/deals keep their existing sort
 * behavior (src/lib/deals/public-deals.ts's SORT_COLUMNS,
 * src/lib/admin/deals/queries.ts) completely untouched.
 *
 * The distinction this exists to keep separate, per the task's own framing:
 *
 *   DEAL QUALITY — whether a price drop is REAL and worth surfacing at all.
 *   Decided entirely by the existing deal engine (src/deals/score.ts's
 *   assessDeal, dealQualification/dealActivation thresholds in config.ts)
 *   and Phase 5/6's website verification gate. NEVER touched here, and
 *   NEVER should be: affiliate availability must not decide whether
 *   something IS a deal.
 *
 *   COMMERCIAL/MERCHANDISING PRIORITY — once a deal already qualifies,
 *   which ones are worth surfacing FIRST/more prominently. This is where
 *   "marketplace/API affiliate deals should ultimately be the highest
 *   commercial priority" (task's own product-direction framing) belongs —
 *   a display-ordering concern, not a qualification one.
 *
 * `dealScore`/`discountPercent`/`savingsAmount` are passed straight through
 * from the existing, unmodified deal engine's own output (deals.score/
 * discount_percent/savings_amount) — this function invents no new scoring
 * math of its own for them, only weights already-computed facts.
 */

export interface MerchandisingPriorityInput {
  /** The deal engine's own 0–100 score (src/deals/score.ts) — unmodified, just weighted here. */
  dealScore: number;
  /** Whether this listing currently has a usable affiliate_url (src/lib/go/resolve-listing.ts) — a merchandising signal only, never a deal-qualification one; a product_url-only deal remains a fully valid deal (Phase 7 item 5/6). */
  affiliateAvailable: boolean;
  /** Hours since this deal was last detected/refreshed — lower is fresher. Negative or non-finite input is treated as "unknown" (no freshness bonus, no penalty). */
  freshnessHours: number;
  discountPercent: number | null;
  savingsAmount: number | null;
}

const WEIGHTS = {
  dealScore: 0.5,
  affiliateBonus: 20,
  freshness: 0.15,
  discountPercent: 0.08,
  savingsAmount: 0.07,
} as const;

/** Full freshness credit at 0h old, none left after this many hours — a gentle decay, not a hard cutoff. */
const FRESHNESS_WINDOW_HOURS = 72;

/** Ringgit savings earning the full savings component — mirrors src/deals/config.ts's own scoreScales.fullSavingsAtAmount so a "big win" reads consistently across both the deal engine's own score and this later merchandising layer. */
const FULL_SAVINGS_AT_AMOUNT = 250;

function clamp01(value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    return 0;
  }

  return value > 1 ? 1 : value;
}

/**
 * A single, deterministic ranking number — higher sorts first. Not
 * currently consumed by any query or UI; provided so a future, deliberate
 * merchandising pass has one well-defined, tested building block to start
 * from rather than inventing ad hoc weighting inline wherever it is
 * eventually wired in.
 */
export function calculateMerchandisingPriority(input: MerchandisingPriorityInput): number {
  const scoreComponent = clamp01(input.dealScore / 100) * 100 * WEIGHTS.dealScore;
  const affiliateComponent = input.affiliateAvailable ? WEIGHTS.affiliateBonus : 0;
  const freshnessRatio = Number.isFinite(input.freshnessHours) && input.freshnessHours >= 0
    ? clamp01(1 - input.freshnessHours / FRESHNESS_WINDOW_HOURS)
    : 0;
  const freshnessComponent = freshnessRatio * 100 * WEIGHTS.freshness;
  const discountComponent = clamp01((input.discountPercent ?? 0) / 100) * 100 * WEIGHTS.discountPercent;
  const savingsComponent = clamp01((input.savingsAmount ?? 0) / FULL_SAVINGS_AT_AMOUNT) * 100 * WEIGHTS.savingsAmount;

  return (
    Math.round((scoreComponent + affiliateComponent + freshnessComponent + discountComponent + savingsComponent) * 100) / 100
  );
}
