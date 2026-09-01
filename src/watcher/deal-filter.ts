/**
 * The cheap, deterministic, pre-AI screen (task item 5): decides whether a
 * freshly-inspected candidate is even worth handing to a DealJudge, let
 * alone ingesting. Pure — no database, no network, no AI call.
 *
 * Reuses EXISTING centralized rules rather than inventing new ones:
 *   - hasTrustworthyDiscountSignal (src/ingestion/adapters/web-crawl/monitoring-priority.ts,
 *     built for the batch collector's own deal-first prioritization) for
 *     the "is this even a genuine, sane discount" sanity check — both
 *     prices present, finite, positive, and current strictly below
 *     reference.
 *   - dealQualification.minDiscountPercent / minSavingsAmount
 *     (src/deals/config.ts, the SAME thresholds src/deals/score.ts's
 *     assessDeal already applies) for "is the drop meaningful".
 *
 * Deliberately OR, not AND, between the two thresholds — task item 5's own
 * explicit wording ("discount >= threshold OR savings >= threshold").
 * assessDeal's `qualifies` (the FINAL deal-qualification decision,
 * evaluated later against Cheapskit's own price history once this
 * candidate is ingested) requires BOTH; this earlier, cheaper gate only
 * decides whether a brand-new candidate is worth a deeper look at all, so
 * it stays intentionally more permissive — a real discount that clears
 * just one threshold is still worth judging, even if it might not end up
 * qualifying as an ACTIVE Cheapskit deal later.
 *
 * Retailer RRP alone still never activates a deal (task item 5's own
 * explicit reminder) — this function has no opinion on `deals.status` at
 * all; that remains entirely assessDeal's/verify-website-candidate.ts's
 * job, downstream and untouched.
 */

import { dealQualification } from "@/deals/config";
import { hasTrustworthyDiscountSignal } from "@/ingestion/adapters/web-crawl/monitoring-priority";

export interface CheapDealFilterInput {
  currentPrice: number | null;
  referencePrice: number | null;
}

export interface CheapDealFilterResult {
  passes: boolean;
  /** Rounded to 2dp, same convention as src/deals/score.ts. Null when `passes` is false because the discount signal itself was not trustworthy. */
  discountPercent: number | null;
  /** Rounded to 2dp. Null under the same condition as discountPercent. */
  savingsAmount: number | null;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function passesCheapDealFilter(input: CheapDealFilterInput): CheapDealFilterResult {
  if (!hasTrustworthyDiscountSignal(input)) {
    return { passes: false, discountPercent: null, savingsAmount: null };
  }

  // Non-null and > 0: guaranteed by hasTrustworthyDiscountSignal above.
  const currentPrice = input.currentPrice as number;
  const referencePrice = input.referencePrice as number;

  const savingsAmount = round2(referencePrice - currentPrice);
  const discountPercent = round2((savingsAmount / referencePrice) * 100);

  const passes =
    discountPercent >= dealQualification.minDiscountPercent || savingsAmount >= dealQualification.minSavingsAmount;

  return { passes, discountPercent, savingsAmount };
}
