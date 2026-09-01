/**
 * The cheap, deterministic, pre-AI screen (task item 5; extended Step 1
 * Part 6/7): decides whether a freshly-inspected candidate is even worth
 * spending a DeepSeek DealVerifier call on, let alone ingesting. Pure — no
 * database, no network, no AI call.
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
 * -----------------------------------------------------------------------------
 * Step 1 Part 6/7 — TWO evidence paths, OR-ed together
 * -----------------------------------------------------------------------------
 * PATH A ("OBSERVED_DROP"): Cheapskit's OWN previously observed price for
 * this exact listing (`previousObservedPrice`, e.g. from
 * src/watcher/known-listing-prices.ts) is genuinely higher than the
 * current price. This is the MORE trustworthy signal — it requires no
 * retailer claim at all — so it is tried FIRST and wins when both paths
 * would otherwise qualify.
 *
 * PATH B ("RETAILER_REFERENCE"): the detail page's own explicit reference/
 * original price (extract.ts's conservative whitelisted `<del>`/`<s>`/
 * was-price-class extraction — never installment/member/shipping text) is
 * higher than the current price. This is what handles a genuinely
 * first-seen product (Part 7's "cold start") that Cheapskit has never
 * observed before at all.
 *
 * `previousObservedPrice` is optional and defaults to omitted/null —
 * every existing caller that never passed it keeps IDENTICAL behavior
 * (Path B only), so this is a strictly additive change.
 *
 * Retailer RRP alone still never activates a deal (task item 5's own
 * explicit reminder) — this function has no opinion on `deals.status` at
 * all; that remains entirely the AI-gated website-candidate pipeline's
 * (src/deals/website-candidate.ts) and verify-website-candidate.ts's job,
 * downstream and untouched by this module.
 */

import { dealQualification } from "@/deals/config";
import { hasTrustworthyDiscountSignal } from "@/ingestion/adapters/web-crawl/monitoring-priority";

export interface CheapDealFilterInput {
  currentPrice: number | null;
  /** The detail page's own explicit reference/original price — Path B. */
  referencePrice: number | null;
  /** Cheapskit's own previously observed price for this exact listing — Path A. Optional; omitted/null preserves pre-Step-1 Path-B-only behavior. */
  previousObservedPrice?: number | null;
}

/** Step 1 Part 6/10's own vocabulary — which evidence path qualified this candidate. Null when `passes` is false. */
export type DealEvidenceType = "OBSERVED_DROP" | "RETAILER_REFERENCE";

export interface CheapDealFilterResult {
  passes: boolean;
  /** Rounded to 2dp, same convention as src/deals/score.ts. Null when `passes` is false because neither evidence path was trustworthy. */
  discountPercent: number | null;
  /** Rounded to 2dp. Null under the same condition as discountPercent. */
  savingsAmount: number | null;
  /** Which reference price this result was computed from. Null when `passes` is false. */
  evidenceType: DealEvidenceType | null;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function computeFrom(currentPrice: number, referencePrice: number): { discountPercent: number; savingsAmount: number; passes: boolean } {
  const savingsAmount = round2(referencePrice - currentPrice);
  const discountPercent = round2((savingsAmount / referencePrice) * 100);

  return {
    discountPercent,
    savingsAmount,
    passes: discountPercent >= dealQualification.minDiscountPercent || savingsAmount >= dealQualification.minSavingsAmount,
  };
}

const NOT_PASSING: CheapDealFilterResult = { passes: false, discountPercent: null, savingsAmount: null, evidenceType: null };

export function passesCheapDealFilter(input: CheapDealFilterInput): CheapDealFilterResult {
  const previousObservedPrice = input.previousObservedPrice ?? null;

  // Path A first — Cheapskit's own observation, tried before any retailer claim.
  if (
    previousObservedPrice !== null &&
    hasTrustworthyDiscountSignal({ currentPrice: input.currentPrice, referencePrice: previousObservedPrice })
  ) {
    const result = computeFrom(input.currentPrice as number, previousObservedPrice);

    if (result.passes) {
      return { passes: true, discountPercent: result.discountPercent, savingsAmount: result.savingsAmount, evidenceType: "OBSERVED_DROP" };
    }
  }

  // Path B — the detail page's own reference/original price.
  if (hasTrustworthyDiscountSignal({ currentPrice: input.currentPrice, referencePrice: input.referencePrice })) {
    const result = computeFrom(input.currentPrice as number, input.referencePrice as number);

    if (result.passes) {
      return { passes: true, discountPercent: result.discountPercent, savingsAmount: result.savingsAmount, evidenceType: "RETAILER_REFERENCE" };
    }
  }

  return NOT_PASSING;
}
