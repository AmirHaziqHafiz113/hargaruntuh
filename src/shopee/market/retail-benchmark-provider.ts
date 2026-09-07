/**
 * The NEW default `MalaysiaMarketPriceProvider`: cache-first, acquisition
 * on top. Never mixes acquisition and benchmarking (task's own explicit
 * instruction) — this module's only job is turning RAW acquired candidates
 * (on-demand-retail-acquisition.ts) into ACCEPTED `MarketPriceObservation`s
 * (via retail-matching.ts's identity gate) and merging them with whatever
 * Cheapskit already had (existing-data-provider.ts, untouched). The actual
 * benchmark arithmetic (median/lowest/confidence) still happens exactly
 * once, downstream, in benchmark.ts — never here.
 *
 * Cache/reuse (task section 10): existing Cheapskit observations are always
 * checked FIRST; live acquisition only runs when they are insufficient —
 * "insufficient" defined as fewer than MIN_CREDIBLE_CACHED_OBSERVATIONS
 * credible (>=MEDIUM identity confidence) observations, mirroring
 * benchmark.ts's own HIGH-confidence threshold (>=3 credible retailers).
 * No new schema/migration: this reads the EXACT SAME already-existing
 * `products`/`listings` columns existing-data-provider.ts always has, and
 * `discovered_pages`'s own `last_checked_at`/`first_discovered_at` are
 * reused as-is by the acquisition provider's cache layer — no new column
 * was needed, so none was added.
 */

import "server-only";

import { fetchExistingCheapskitMarketObservations } from "./existing-data-provider";
import { createOnDemandRetailAcquisitionProvider } from "./on-demand-retail-acquisition";
import { matchRetailCandidate } from "./retail-matching";
import type { MalaysiaRetailAcquisitionProvider, RetailAcquisitionQuery, RetailCandidate } from "./retail-types";
import type { IdentityConfidence, MalaysiaMarketPriceProvider, MarketPriceObservation, MarketPriceProviderResult, MarketPriceQuery } from "./types";

/** Mirrors benchmark.ts's own HIGH-confidence retailer-count threshold — once cache already clears this bar, live acquisition would only add cost for no benchmark-quality improvement. */
const MIN_CREDIBLE_CACHED_OBSERVATIONS = 3;

function isCredible(observation: MarketPriceObservation): boolean {
  return observation.identityConfidence !== "LOW";
}

/**
 * The accepted-observation gate (task section 7): merchant, exact URL,
 * current price, MYR-normalized currency untouched here (benchmark.ts
 * already treats price as MYR-denominated, matching every other provider),
 * availability, timestamp, and identity confidence are all required — no
 * URL means this candidate can never become an observation, checked here
 * explicitly rather than only relying on the acquisition layer never
 * producing one.
 */
function toObservation(candidate: RetailCandidate, identityConfidence: IdentityConfidence): MarketPriceObservation | null {
  if (!candidate.url || candidate.url.trim().length === 0) {
    return null;
  }

  if (!Number.isFinite(candidate.currentPrice) || candidate.currentPrice <= 0) {
    return null;
  }

  return {
    merchantName: candidate.merchant,
    productTitle: candidate.title,
    price: candidate.currentPrice,
    url: candidate.url,
    availability: candidate.availability,
    sourceType: "ESTABLISHED_RETAILER",
    observedAt: candidate.capturedAt,
    identityConfidence,
  };
}

export interface RetailBenchmarkProviderDependencies {
  /** Injectable for tests. Defaults to the real cache read (existing-data-provider.ts), untouched. */
  fetchCached?: (query: MarketPriceQuery) => Promise<MarketPriceProviderResult>;
  /** Injectable for tests. Defaults to the real on-demand acquisition provider. */
  acquisitionProvider?: MalaysiaRetailAcquisitionProvider;
  /** Injectable for tests. Defaults to the real deterministic+AI matcher. */
  matchCandidate?: typeof matchRetailCandidate;
}

/**
 * Creates the combined cache-then-acquisition provider. `query.brand` and
 * `query.model` must both be present for live acquisition to run at all —
 * without them there is nothing concrete to search retailers for (the
 * caller, market-qualify.ts, already never reaches this provider at all
 * when product-identity confidence is LOW, so this is only ever a defensive
 * guard, not the primary gate).
 */
export function createMalaysiaRetailBenchmarkProvider(deps: RetailBenchmarkProviderDependencies = {}): MalaysiaMarketPriceProvider {
  const fetchCached = deps.fetchCached ?? fetchExistingCheapskitMarketObservations;
  const acquisitionProvider = deps.acquisitionProvider ?? createOnDemandRetailAcquisitionProvider();
  const matchCandidate = deps.matchCandidate ?? matchRetailCandidate;

  return {
    providerName: "malaysia-retail-benchmark",

    async fetchObservations(query: MarketPriceQuery): Promise<MarketPriceProviderResult> {
      const cached = await fetchCached(query);
      const credibleCachedCount = cached.observations.filter(isCredible).length;

      // Sufficient evidence already on hand — no live acquisition needed
      // (task section 10: "only search when evidence is insufficient").
      if (credibleCachedCount >= MIN_CREDIBLE_CACHED_OBSERVATIONS) {
        return cached;
      }

      if (!query.brand || !query.model) {
        return cached;
      }

      const acquisitionQuery: RetailAcquisitionQuery = {
        brand: query.brand,
        model: query.model,
        modelNumber: query.modelNumber ?? null,
        variant: query.variant ?? null,
        category: query.category ?? null,
        searchName: `${query.brand} ${query.model}`.trim().toLowerCase(),
      };

      let acquiredCandidates: RetailCandidate[];

      try {
        acquiredCandidates = (await acquisitionProvider.acquireCandidates(acquisitionQuery)).candidates;
      } catch (error) {
        // Acquisition is an enhancement on top of whatever cache already
        // had — never a hard dependency the whole benchmark can be broken
        // by (same fail-open convention as existing-data-provider.ts).
        console.error("[shopee-retail-benchmark] acquisition failed:", error);

        return cached;
      }

      const shopeeTitle = query.shopeeTitle ?? acquisitionQuery.searchName;
      const existingUrls = new Set(cached.observations.map((observation) => observation.url));
      const acceptedObservations: MarketPriceObservation[] = [];

      for (const candidate of acquiredCandidates) {
        if (existingUrls.has(candidate.url)) {
          continue;
        }

        const decision = await matchCandidate(shopeeTitle, candidate.title, acquisitionQuery);

        if (!decision.accepted) {
          continue;
        }

        const observation = toObservation(candidate, decision.identityConfidence);

        if (observation) {
          acceptedObservations.push(observation);
          existingUrls.add(observation.url);
        }
      }

      return { observations: [...cached.observations, ...acceptedObservations] };
    },
  };
}
