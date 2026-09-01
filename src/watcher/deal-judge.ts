/**
 * The AI-judge interface and its deterministic default provider (task
 * items 6/7). NO external AI API is called anywhere in this file — this
 * is deliberately just a clean interface plus a placeholder implementation
 * so the rest of the watcher's data flow (run-deal-watch-check.ts) has a
 * real, swappable judge to call today, before a real AI provider exists.
 *
 * -----------------------------------------------------------------------------
 * AI responsibility boundary (task item 7) — documented explicitly here,
 * the one place every future real provider implementation will live
 * alongside:
 * -----------------------------------------------------------------------------
 * AI is NOT responsible for, and a DealJudge implementation must NEVER be
 * asked to:
 *   - scrape or fetch anything (inspect-candidate.ts already did that)
 *   - calculate a price (deal-filter.ts/inspect-candidate.ts already did)
 *   - determine whether a mathematical discount exists (deal-filter.ts's
 *     job, using hasTrustworthyDiscountSignal + dealQualification —
 *     DealJudgeInput is only ever built from a candidate that ALREADY
 *     passed that filter)
 *   - fabricate a missing price — DealJudgeInput.currentPrice/
 *     referencePrice are both required, non-null numbers by the time they
 *     reach here; a judge must never invent one that wasn't observed
 *
 * AI IS responsible for optional, purely ADVISORY judgment on top of an
 * already-established, real discount: "is this commercially interesting
 * enough to surface?" — using signals such as discount %, absolute RM
 * savings, product category, brand, availability, freshness, affiliate
 * availability, and historical price context (once available). Deal TRUTH
 * (does a genuine price drop exist, and does it qualify Cheapskit's own
 * deal engine) remains entirely deterministic — src/deals/score.ts's
 * assessDeal, evaluated later, completely independent of any DealJudge
 * verdict.
 */

import { scoreScales, scoreWeights } from "@/deals/config";

import type { DealJudge, DealJudgeInput, DealJudgeVerdict } from "./types";

function clamp01(value: number): number {
  if (value < 0) return 0;

  return value > 1 ? 1 : value;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Placeholder cut for the DETERMINISTIC DEFAULT provider only — trivially
 * replaced (or made per-category/per-retailer) once a real AI provider
 * exists; never read by anything outside this file, and never a stand-in
 * for dealActivation.minScoreForActive (src/deals/config.ts), which
 * governs Cheapskit's own deal engine and is untouched by this module.
 */
const NOOP_STRONG_DEAL_SCORE_THRESHOLD = 50;

/**
 * Deterministic 0-100 score reusing the EXISTING deal-engine's own
 * price-drop/savings weighting building blocks (src/deals/config.ts's
 * scoreScales/scoreWeights) rather than a fabricated new formula — the
 * same "reuse centralized rules" instruction deal-filter.ts follows.
 * Rating/reviews components are omitted (no marketplace metadata exists
 * pre-ingestion for a brand-new watch candidate); the remaining
 * priceDrop+savings weight (80 of 100 points in the deal engine's own
 * scale) is rescaled to a full 0-100 range so this score is comparable to
 * a real deal's own `deals.score` at a glance.
 */
function computeNoOpScore(discountPercent: number, savingsAmount: number): number {
  const priceDropRatio = clamp01(discountPercent / scoreScales.fullPriceDropAtPercent);
  const savingsRatio = clamp01(savingsAmount / scoreScales.fullSavingsAtAmount);
  const raw = priceDropRatio * scoreWeights.priceDrop + savingsRatio * scoreWeights.savings;
  const maxRaw = scoreWeights.priceDrop + scoreWeights.savings;

  return round2((raw / maxRaw) * 100);
}

/**
 * The deterministic, no-network default DealJudge. Every input reaching
 * `evaluate` here already cleared deal-filter.ts's cheap deterministic
 * filter (see run-deal-watch-check.ts's orchestration) — this default
 * never has to re-derive whether a discount is real, only how
 * commercially interesting it looks, using ONLY the same-request inputs
 * (no network, no history lookup, no external call of any kind):
 *
 *   - out of stock -> IGNORE (not worth surfacing right now regardless of
 *     how good the price looks)
 *   - otherwise, a deterministic score derived from discount%/savings;
 *     STRONG_DEAL at/above NOOP_STRONG_DEAL_SCORE_THRESHOLD, WATCH below it
 *
 * `affiliateAvailable` is intentionally NOT read here — see this module's
 * own AI-responsibility doc and DealJudgeInput's own field doc: affiliate
 * availability is a COMMERCIAL PRIORITY signal (task item 8), handled
 * entirely separately by calculateMerchandisingPriority
 * (src/deals/merchandising-priority.ts), never mixed into the verdict a
 * judge (real or default) returns here.
 */
export function createNoOpDealJudge(): DealJudge {
  return {
    evaluate(input: DealJudgeInput): DealJudgeVerdict {
      if (input.availability === "out_of_stock") {
        return { verdict: "IGNORE", score: 0, reason: "Product is currently out of stock." };
      }

      const score = computeNoOpScore(input.discountPercent, input.savingsAmount);

      if (score >= NOOP_STRONG_DEAL_SCORE_THRESHOLD) {
        return {
          verdict: "STRONG_DEAL",
          score,
          reason: `Discount ${input.discountPercent}% / savings ${input.savingsAmount} clears the deterministic strong-deal cut.`,
        };
      }

      return {
        verdict: "WATCH",
        score,
        reason: `Discount ${input.discountPercent}% / savings ${input.savingsAmount} is worth tracking but not yet a strong deal.`,
      };
    },
  };
}
