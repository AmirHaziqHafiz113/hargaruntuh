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
 *
 * -----------------------------------------------------------------------------
 * Rejection-reason observability (production-diagnosis follow-up)
 * -----------------------------------------------------------------------------
 * Production showed `candidatesInspected=8 filteredOut=8 aiVerifierCalls=0`
 * with no way to tell WHY — every failure used to collapse into one
 * identical `{ passes: false, ... }` shape. This now classifies exactly
 * which condition rejected the candidate (DealFilterRejectionReason, below)
 * and echoes the three price inputs back in `facts`, so a caller can log or
 * count reasons without re-deriving them. This is diagnosis only — it does
 * NOT change which candidates pass; every existing pass/fail decision below
 * is untouched.
 *
 * -----------------------------------------------------------------------------
 * Availability precedence (currentPrice=null diagnosis follow-up Part 8)
 * -----------------------------------------------------------------------------
 * A DEFINITIVELY unavailable product (`out_of_stock`) is rejected as
 * UNAVAILABLE before any price evidence is even evaluated — a genuinely
 * out-of-stock product is not worth AI/deal math regardless of what its
 * (possibly still-listed) price says. `availability` is optional and
 * defaults to omitted/unknown, preserving identical behavior for every
 * caller that never passes it (same additive-extension posture as
 * `previousObservedPrice`).
 */

import type { AvailabilityStatus } from "@/ingestion/adapters/web-crawl/types";

import { dealQualification } from "@/deals/config";
import { hasTrustworthyDiscountSignal } from "@/ingestion/adapters/web-crawl/monitoring-priority";

export interface CheapDealFilterInput {
  currentPrice: number | null;
  /** The detail page's own explicit reference/original price — Path B. */
  referencePrice: number | null;
  /** Cheapskit's own previously observed price for this exact listing — Path A. Optional; omitted/null preserves pre-Step-1 Path-B-only behavior. */
  previousObservedPrice?: number | null;
  /** Optional; omitted/null/"unknown" never rejects on availability grounds — only an explicit "out_of_stock" short-circuits to UNAVAILABLE, before any price evidence is evaluated. */
  availability?: AvailabilityStatus | null;
}

/** Step 1 Part 6/10's own vocabulary — which evidence path qualified this candidate. Null when `passes` is false. */
export type DealEvidenceType = "OBSERVED_DROP" | "RETAILER_REFERENCE";

/**
 * Why a candidate was rejected — evaluated in this priority order (most
 * fundamental gap first):
 *
 *   UNAVAILABLE                 — the product is DEFINITIVELY out of stock
 *                                 (availability === "out_of_stock") — checked
 *                                 FIRST, before any price evidence at all;
 *                                 never worth AI/deal math regardless of
 *                                 what price data happens to still be listed.
 *   NO_CURRENT_PRICE            — the detail page itself had no observable
 *                                 current price at all; nothing else can be
 *                                 evaluated without it.
 *   NO_REFERENCE_OR_PREVIOUS    — a current price exists, but NEITHER Path A
 *                                 (Cheapskit's own previousObservedPrice)
 *                                 NOR Path B (the detail page's own
 *                                 referencePrice) had a usable (present,
 *                                 finite, positive) value at all.
 *   CURRENT_NOT_BELOW_REFERENCE — at least one usable reference existed, but
 *                                 the current price was not genuinely lower
 *                                 than it (equal, or the retailer's
 *                                 "reference" was actually lower/invalid) —
 *                                 no real drop to evaluate.
 *   BELOW_THRESHOLD             — a genuine drop existed on at least one
 *                                 path, but cleared NEITHER
 *                                 dealQualification.minDiscountPercent NOR
 *                                 minSavingsAmount. Reported as ONE reason
 *                                 rather than split discount-too-low/
 *                                 savings-too-low counters: the gate itself
 *                                 is a single OR condition (either alone
 *                                 would have passed), so a failure here
 *                                 always means BOTH were insufficient
 *                                 together — splitting it into two counters
 *                                 would imply an AND relationship the code
 *                                 does not have. The exact numbers are still
 *                                 available via discountPercent/savingsAmount
 *                                 (computed even when passes is false, see
 *                                 below) for anyone who needs the specific
 *                                 shortfall.
 */
export type DealFilterRejectionReason =
  | "UNAVAILABLE"
  | "NO_CURRENT_PRICE"
  | "NO_REFERENCE_OR_PREVIOUS_PRICE"
  | "CURRENT_NOT_BELOW_REFERENCE"
  | "BELOW_THRESHOLD";

export interface CheapDealFilterResult {
  passes: boolean;
  /** Rounded to 2dp, same convention as src/deals/score.ts. On a BELOW_THRESHOLD rejection this is the actual (sub-threshold) computed value from whichever path came closest — the numeric evidence behind the rejection. Null for every other rejection reason, where no genuine drop was ever computed. */
  discountPercent: number | null;
  /** Rounded to 2dp. Same "populated on BELOW_THRESHOLD only" rule as discountPercent. */
  savingsAmount: number | null;
  /** Which reference price this result was computed from. Null when `passes` is false. */
  evidenceType: DealEvidenceType | null;
  /** Null when `passes` is true. See DealFilterRejectionReason's own doc for exactly what each value means. */
  reason: DealFilterRejectionReason | null;
  /** The three price inputs, echoed back verbatim — lets a caller (safe debug sample logging, aggregate counters) report/log the exact evidence a decision was based on without re-threading the original CheapDealFilterInput separately. */
  facts: {
    currentPrice: number | null;
    referencePrice: number | null;
    previousObservedPrice: number | null;
  };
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

/** Present, finite, and positive — the same "usable at all" bar hasTrustworthyDiscountSignal itself enforces, used here purely to CLASSIFY a rejection, never to decide pass/fail (that stays entirely hasTrustworthyDiscountSignal's job below, unchanged). */
function isUsableReferencePrice(price: number | null): boolean {
  return price !== null && Number.isFinite(price) && price > 0;
}

export function passesCheapDealFilter(input: CheapDealFilterInput): CheapDealFilterResult {
  const previousObservedPrice = input.previousObservedPrice ?? null;
  const facts = { currentPrice: input.currentPrice, referencePrice: input.referencePrice, previousObservedPrice };

  // Checked FIRST, before any price evidence — a definitively unavailable
  // product is never worth AI/deal math (Part 8).
  if (input.availability === "out_of_stock") {
    return { passes: false, discountPercent: null, savingsAmount: null, evidenceType: null, reason: "UNAVAILABLE", facts };
  }

  let bestBelowThreshold: { discountPercent: number; savingsAmount: number } | null = null;
  let anyGenuineDrop = false;

  // Path A first — Cheapskit's own observation, tried before any retailer claim.
  if (
    previousObservedPrice !== null &&
    hasTrustworthyDiscountSignal({ currentPrice: input.currentPrice, referencePrice: previousObservedPrice })
  ) {
    anyGenuineDrop = true;

    const result = computeFrom(input.currentPrice as number, previousObservedPrice);

    if (result.passes) {
      return { passes: true, discountPercent: result.discountPercent, savingsAmount: result.savingsAmount, evidenceType: "OBSERVED_DROP", reason: null, facts };
    }

    bestBelowThreshold = result;
  }

  // Path B — the detail page's own reference/original price.
  if (hasTrustworthyDiscountSignal({ currentPrice: input.currentPrice, referencePrice: input.referencePrice })) {
    anyGenuineDrop = true;

    const result = computeFrom(input.currentPrice as number, input.referencePrice as number);

    if (result.passes) {
      return { passes: true, discountPercent: result.discountPercent, savingsAmount: result.savingsAmount, evidenceType: "RETAILER_REFERENCE", reason: null, facts };
    }

    bestBelowThreshold = bestBelowThreshold ?? result;
  }

  // Neither path passed — classify exactly why (diagnosis only; the
  // pass/fail decision above is already final).
  const hasUsablePrevious = isUsableReferencePrice(previousObservedPrice);
  const hasUsableReference = isUsableReferencePrice(input.referencePrice);

  let reason: DealFilterRejectionReason;

  if (input.currentPrice === null) {
    reason = "NO_CURRENT_PRICE";
  } else if (!hasUsablePrevious && !hasUsableReference) {
    reason = "NO_REFERENCE_OR_PREVIOUS_PRICE";
  } else if (!anyGenuineDrop) {
    reason = "CURRENT_NOT_BELOW_REFERENCE";
  } else {
    reason = "BELOW_THRESHOLD";
  }

  return {
    passes: false,
    discountPercent: bestBelowThreshold?.discountPercent ?? null,
    savingsAmount: bestBelowThreshold?.savingsAmount ?? null,
    evidenceType: null,
    reason,
    facts,
  };
}
