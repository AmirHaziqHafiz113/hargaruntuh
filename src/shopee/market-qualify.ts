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
  /** Cost-optimization (task Part B section 13) — previously-accepted retailer URLs for this exact listing, passed straight through to the acquisition-backed provider. See market/known-retailer-urls.ts. */
  knownRetailerUrls?: Array<{ url: string; merchantName: string }>;
}

export interface QualifyShopeeDealOptions {
  /** Injectable for tests. Defaults to the real (Cheapskit-existing-data-only) provider — see that module's own audited-gap doc. */
  fetchMarketObservations?: (query: MarketPriceQuery) => Promise<MarketPriceProviderResult>;
}

export type ShopeeDealEvidenceType = "MALAYSIA_RETAIL_BENCHMARK" | "RETAILER_REFERENCE" | "CHEAPSKIT_PRICE_HISTORY";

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
 * fails open (see existing-data-provider.ts's own doc).
 *
 * -----------------------------------------------------------------------------
 * Discovery eligibility vs. identity confidence (production bug fix: "KNOWN_BRANDS
 * must not become a whitelist for market discovery")
 * -----------------------------------------------------------------------------
 * A LOW-confidence identity used to short-circuit straight to
 * MARKET_MATCH_UNCERTAIN unconditionally — meaning ANY product whose brand
 * wasn't in the curated KNOWN_BRANDS list never got searched at all, no
 * matter how distinctive its title otherwise was (the DESSINI production
 * incident). The gate below now only skips discovery when the identity is
 * BOTH low-confidence AND not discovery-eligible
 * (`identity.discoveryEligible`, product-identity.ts's own separate,
 * cheaper "is there enough distinctive content to search for at all"
 * assessment — never a claim of real identity confidence). `confidence`
 * itself is UNCHANGED here and still stays LOW for an unrecognised brand;
 * only whether the (bounded, still-strictly-verified) discovery stage runs
 * at all has changed. Final evidence acceptance is untouched — it still
 * runs through retail-matching.ts's own strict deterministic+AI pipeline
 * (task: "Broad discovery does NOT weaken evidence acceptance").
 */
export async function qualifyShopeeDealAgainstMarket(
  input: QualifyShopeeDealInput,
  options: QualifyShopeeDealOptions = {}
): Promise<ShopeeMarketQualification> {
  const identity = extractShopeeProductIdentity(input.productTitle);

  const fetchObservations = options.fetchMarketObservations ?? createMalaysiaRetailBenchmarkProvider().fetchObservations;

  const marketEvidence =
    identity.confidence === "LOW" && !identity.discoveryEligible
      ? MARKET_MATCH_UNCERTAIN_RESULT
      : computeMarketBenchmark(
          (
            await fetchObservations({
              brand: identity.brand,
              model: identity.model,
              variant: identity.variant,
              modelNumber: identity.modelNumber,
              shopeeTitle: input.productTitle,
              possibleBrand: identity.possibleBrand,
              possibleModel: identity.possibleModel,
              knownRetailerUrls: input.knownRetailerUrls,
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

/**
 * INDEPENDENT evidence for an automated (Apify) deal: credible external
 * Malaysian retail pricing — a real market median backed by HIGH or MEDIUM
 * confidence (two or more trusted/verified retailers, or an official RRP with
 * retailers). Cheapskit's own tracked retailer listings arrive through this
 * same benchmark (existing-data-provider), so they count as well.
 *
 * Deliberately NOT independent evidence:
 *   - the seller's own original / strike-through price (the `RETAILER_REFERENCE`
 *     fallback above): it is the seller's claim about their own listing and is
 *     trivially inflatable. Used on its own, it must never activate an automated deal.
 *   - a LOW-confidence benchmark (a single retailer): too weak to carry a deal alone.
 *
 * Cheapskit's own price HISTORY for the listing is not (yet) an input here; a
 * brand-new listing has none, and this is the conservative choice.
 */
export function hasIndependentMarketEvidence(qualification: Pick<ShopeeMarketQualification, "evidenceType" | "marketEvidence">): boolean {
  const evidence = qualification.marketEvidence;

  return (
    qualification.evidenceType === "MALAYSIA_RETAIL_BENCHMARK" &&
    evidence.status === "ok" &&
    evidence.medianRetailPrice !== null &&
    (evidence.confidence === "HIGH" || evidence.confidence === "MEDIUM")
  );
}
