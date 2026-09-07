/**
 * Malaysia-retail-benchmark-first Shopee deal qualification.
 *
 * -----------------------------------------------------------------------------
 * Malaysia retail comparison is now PRIMARY — Shopee's own "Original
 * Price" is optional
 * -----------------------------------------------------------------------------
 * Cheapskit's core question is "how cheap is this Shopee offer compared
 * with what this exact product actually costs from credible retailers in
 * Malaysia?" — NOT "is Shopee claiming a discount?". This module computes
 * product identity + the Malaysia retail benchmark ONCE, then decides which
 * reference price the shared deterministic filter (src/watcher/deal-filter.ts,
 * website-shared, untouched) should qualify this Shopee candidate against:
 *
 *   1. MALAYSIA_RETAIL_BENCHMARK (preferred) — `medianRetailPrice`, when a
 *      credible retail benchmark exists at all (>= 1 credible retailer —
 *      even LOW confidence is still usable evidence, just labelled
 *      "Limited retail evidence" rather than "typical price").
 *   2. RETAILER_REFERENCE (legacy fallback) — Shopee's OWN declared
 *      reference/original price, used ONLY when no retail benchmark could
 *      be computed at all (INSUFFICIENT_EVIDENCE or MARKET_MATCH_UNCERTAIN)
 *      — this is the ONLY place Shopee's own claim still drives
 *      qualification, and only when nothing independent exists at all.
 *   3. Neither — NO_REFERENCE_PRICE (nothing to compare against).
 *
 * Whichever evidence type wins, the SAME `computeMarketBenchmark`/
 * `computeShopeeVsMarketComparison` result is reused for the AI judge —
 * never recomputed, never a second DB round-trip.
 */

import "server-only";

import { computeMarketBenchmark, MARKET_MATCH_UNCERTAIN_RESULT, type MarketBenchmarkResult } from "./market/benchmark";
import { computeShopeeVsMarketComparison, type ShopeeVsMarketComparison } from "./market/comparison";
import { createMalaysiaRetailBenchmarkProvider } from "./market/retail-benchmark-provider";
import type { MarketPriceProviderResult, MarketPriceQuery } from "./market/types";
import { extractShopeeProductIdentity, type ShopeeProductIdentity } from "./product-identity";

export interface QualifyShopeeDealInput {
  productTitle: string;
  /** The Shopee price actually being compared — see priceQualifier for whether it is conditional (task: AFTER-VOUCHER SAFETY). */
  shopeePrice: number;
  /** Shopee's own declared reference/"original" price, when one was captured — OPTIONAL (task: "Shopee seller Original Price is OPTIONAL information only"). */
  sellerOriginalPrice: number | null;
}

export interface QualifyShopeeDealOptions {
  /** Injectable for tests. Defaults to the real (Cheapskit-existing-data-only) provider — see that module's own audited-gap doc. */
  fetchMarketObservations?: (query: MarketPriceQuery) => Promise<MarketPriceProviderResult>;
}

export type ShopeeDealEvidenceType = "MALAYSIA_RETAIL_BENCHMARK" | "RETAILER_REFERENCE";

export interface ShopeeMarketQualification {
  identity: ShopeeProductIdentity;
  marketEvidence: MarketBenchmarkResult;
  comparison: ShopeeVsMarketComparison;
  /** `referencePrice: null` (evidenceType null) means NO_REFERENCE_PRICE — nothing to compare against at all. */
  evidenceType: ShopeeDealEvidenceType | null;
  referencePrice: number | null;
}

/**
 * Computes product identity + the Malaysia retail benchmark ONCE, and
 * decides the qualification reference price per this module's own
 * precedence doc above. Never throws — the underlying provider itself
 * fails open (see existing-data-provider.ts's own doc), and a LOW-confidence
 * identity short-circuits straight to MARKET_MATCH_UNCERTAIN without ever
 * querying anything (task: "If match confidence is not sufficient:
 * MARKET_MATCH_UNCERTAIN. Do not fabricate comparisons.").
 */
export async function qualifyShopeeDealAgainstMarket(
  input: QualifyShopeeDealInput,
  options: QualifyShopeeDealOptions = {}
): Promise<ShopeeMarketQualification> {
  const identity = extractShopeeProductIdentity(input.productTitle);

  const fetchObservations = options.fetchMarketObservations ?? createMalaysiaRetailBenchmarkProvider().fetchObservations;

  const marketEvidence =
    identity.confidence === "LOW"
      ? MARKET_MATCH_UNCERTAIN_RESULT
      : computeMarketBenchmark(
          (
            await fetchObservations({
              brand: identity.brand,
              model: identity.model,
              variant: identity.variant,
              shopeeTitle: input.productTitle,
            })
          ).observations
        );

  const comparison = computeShopeeVsMarketComparison(
    { sellerOriginalPrice: input.sellerOriginalPrice, shopeePrice: input.shopeePrice },
    marketEvidence
  );

  if (marketEvidence.medianRetailPrice !== null) {
    return { identity, marketEvidence, comparison, evidenceType: "MALAYSIA_RETAIL_BENCHMARK", referencePrice: marketEvidence.medianRetailPrice };
  }

  if (input.sellerOriginalPrice !== null) {
    return { identity, marketEvidence, comparison, evidenceType: "RETAILER_REFERENCE", referencePrice: input.sellerOriginalPrice };
  }

  return { identity, marketEvidence, comparison, evidenceType: null, referencePrice: null };
}
