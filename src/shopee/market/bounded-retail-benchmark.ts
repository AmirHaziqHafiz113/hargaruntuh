/**
 * A request-budgeted Malaysia retail benchmark provider for the AUTOMATED
 * (Apify) Shopee verification path.
 *
 * The normal provider (retail-benchmark-provider.ts) can fan out into dozens
 * of requests for one product — retailer-native sitemap acquisition (up to 60
 * fetches), 2 Tavily searches, up to 10+ candidate page fetches, a DeepSeek
 * product-match per candidate. That is fine for a one-off admin action but not
 * for a run that must fit inside a Cloudflare invocation's subrequest budget.
 *
 * This wraps the SAME provider (createMalaysiaRetailBenchmarkProvider) through
 * its existing dependency-injection points — no copy of its matching logic —
 * and charges every external operation against the OPTIONAL-EVIDENCE allowance
 * it was given. That allowance is only what is left after the run's base cost
 * and the verification's mandatory tail (marketplace/snapshot reads, existing-
 * deal lookup, the DeepSeek judge, the deal write, the outcome write) have
 * been reserved elsewhere (apify-verification.ts). So collecting evidence can
 * never take capacity the judge needs.
 *
 * An optional operation that does not fit the allowance is REFUSED, not run:
 * it returns an empty/negative result and sets `evidenceCapped`. That is NOT a
 * budget deferral — the verification continues with the evidence already
 * gathered and the judge still runs. Only a shortage of REQUIRED capacity
 * defers a verification (apify-verification.ts).
 *
 * Charging is by what actually costs requests, not worst-case flat rates:
 *   - candidate page fetch: the real number of HTTP hops it made (the inner
 *     fetch spends one unit of a FetchBudget per hop, which is read back);
 *   - product match: free when the deterministic matcher decides (HIGH or LOW
 *     confidence); the worst-case DeepSeek cost only for an ambiguous title;
 *   - Tavily search: the search plus its usage-ledger insert.
 *
 * Automated-mode differences from the unbounded provider:
 *   - retailer-native sitemap acquisition is OFF (its fan-out is the largest);
 *   - candidate pages follow at most 1 redirect (2 hops);
 *   - everything else (existing-data lookup, Tavily discovery, page fetch,
 *     deterministic + AI matching) is the real implementation.
 *
 * The manual / Chrome-extension flow does NOT use this: it keeps the
 * unbounded provider and its expected results.
 */

import "server-only";

import { getEnforcingRequestMeter, type InvocationRequestMeter } from "@/lib/observability/request-meter";
import type { FetchBudget } from "@/ingestion/adapters/web-crawl/discovery/fetch";
import { createScheduledInvocationBudget } from "@/operations/scheduler/scheduled-invocation-budget";

import { fetchExistingCheapskitMarketObservations } from "./existing-data-provider";
import { listActiveRetailerSources } from "./on-demand-retail-acquisition";
import { fetchAndExtractRetailProduct } from "./retail-fetch";
import { createMalaysiaRetailBenchmarkProvider, type RetailBenchmarkProviderDependencies } from "./retail-benchmark-provider";
import { classifyRetailCandidateMatch, matchRetailCandidate } from "./retail-matching";
import { createTavilyRetailUrlDiscoveryProvider } from "./tavily/tavily-retail-url-discovery";
import type { MalaysiaMarketPriceProvider } from "./types";

/**
 * Request cost per external operation. `existingDataRead` and
 * `knownRetailerHostnames` are counted from the code (existing-data-provider.ts
 * runs 2 queries; listActiveRetailerSources runs 1). A Tavily search and a
 * DeepSeek call each also write one usage-ledger row (a Supabase subrequest).
 */
export const MARKET_REQUEST_COSTS = {
  /** The cached-evidence read: existing-data-provider (products-by-brand + listings = 2) + stored market observations (1). */
  existingDataRead: 3,
  /** listActiveRetailerSources (known-retailer hostnames). */
  knownRetailerHostnames: 1,
  /** One Tavily search + its usage-event insert. */
  tavilySearch: 2,
  /** Most HTTP hops one candidate page may make (the page plus at most one redirect). Each hop costs 1, charged as actually spent. */
  candidatePageMaxHops: 2,
  /** One AMBIGUOUS product match: a DeepSeek call that may retry once + its usage-event insert. Deterministic matches cost 0. */
  ambiguousCandidateMatch: 3,
} as const;

/**
 * The smallest optional-evidence allowance in which ONE useful pass can run:
 * existing-data read + hostnames + one Tavily search + one page (worst-case
 * hops). Below this the verification is deferred up front rather than started
 * with no way to gather any evidence.
 */
export const MIN_USEFUL_MARKET_BUDGET =
  MARKET_REQUEST_COSTS.existingDataRead +
  MARKET_REQUEST_COSTS.knownRetailerHostnames +
  MARKET_REQUEST_COSTS.tavilySearch +
  MARKET_REQUEST_COSTS.candidatePageMaxHops;

export interface BoundedBenchmarkState {
  readonly limit: number;
  /** Requests charged so far (worst-case accounting). */
  readonly used: number;
  readonly remaining: number;
  /**
   * True once ANY optional operation was refused because the evidence allowance
   * was used up — the market comparison used the evidence it had. Informational:
   * this is deliberately NOT a request-budget deferral.
   */
  readonly evidenceCapped: boolean;
  /** True only if more was charged than the allowance — impossible by construction; a defensive tripwire the caller checks before the judge. */
  readonly overrun: boolean;
}

export interface BoundedRetailBenchmark {
  provider: MalaysiaMarketPriceProvider;
  state: BoundedBenchmarkState;
}

export type BoundedBenchmarkInner = Required<Pick<RetailBenchmarkProviderDependencies, "fetchCached" | "urlDiscoveryProvider" | "fetchCandidatePage" | "matchCandidate">> & {
  listKnownRetailerHostnames: () => Promise<ReadonlySet<string>>;
};

function defaultInner(): BoundedBenchmarkInner {
  return {
    fetchCached: fetchExistingCheapskitMarketObservations,
    urlDiscoveryProvider: createTavilyRetailUrlDiscoveryProvider(),
    fetchCandidatePage: fetchAndExtractRetailProduct,
    matchCandidate: matchRetailCandidate,
    listKnownRetailerHostnames: async () => new Set((await listActiveRetailerSources()).map((source) => source.hostname)),
  };
}

export interface BoundedBenchmarkOptions {
  /** Requests that must stay available for the mandatory tail once the pre-market reads are done. Only meaningful with a meter. */
  tailReserve?: number;
  /** The invocation's real request meter. Defaults to the ambient one; pass null to force the static allowance only. */
  meter?: InvocationRequestMeter | null;
}

export function createBoundedMalaysiaRetailBenchmarkProvider(
  limit: number,
  innerOverrides: Partial<BoundedBenchmarkInner> = {},
  options: BoundedBenchmarkOptions = {}
): BoundedRetailBenchmark {
  const tailReserve = options.tailReserve ?? 0;
  const meterOverride = options.meter;
  // On a metered (Workers Free) invocation the REAL request count backs every decision below, in
  // addition to this provider's own fan-out allowance. When the pre-market reads are done, only the
  // mandatory tail still has to be protected.
  const meter = meterOverride === undefined ? getEnforcingRequestMeter() : meterOverride;
  const inner: BoundedBenchmarkInner = { ...defaultInner(), ...innerOverrides };
  const budget = createScheduledInvocationBudget(Math.max(0, limit));
  let evidenceCapped = false;
  let overrun = false;

  /** Reserves `cost` or records that the optional allowance refused it. */
  function charge(cost: number): boolean {
    if (cost <= 0) {
      return true;
    }

    if (meter && !meter.canSpendOptional(cost)) {
      evidenceCapped = true;

      return false;
    }

    if (budget.reserve(cost)) {
      return true;
    }

    evidenceCapped = true;

    return false;
  }

  const provider = createMalaysiaRetailBenchmarkProvider({
    fetchCached: async (query) => {
      // The pre-market reads (marketplace ids, deal snapshot) are behind us: from here only the mandatory tail is protected.
      meter?.setMandatoryReserve(tailReserve);

      return charge(MARKET_REQUEST_COSTS.existingDataRead) ? inner.fetchCached(query) : { observations: [] };
    },

    // Retailer-native sitemap acquisition is disabled in automated mode.
    acquisitionProvider: { providerName: "bounded-disabled", acquireCandidates: async () => ({ candidates: [] }) },

    listKnownRetailerHostnames: async () => (charge(MARKET_REQUEST_COSTS.knownRetailerHostnames) ? inner.listKnownRetailerHostnames() : new Set<string>()),

    urlDiscoveryProvider: {
      providerName: inner.urlDiscoveryProvider.providerName,
      discoverCandidateUrls: async (query, options) =>
        charge(MARKET_REQUEST_COSTS.tavilySearch) ? inner.urlDiscoveryProvider.discoverCandidateUrls(query, options) : { candidates: [] },
    },

    fetchCandidatePage: async (params) => {
      // The inner fetch spends one unit per HTTP hop, so give it a private
      // budget capped at what the allowance can still afford and charge what was
      // ACTUALLY spent (typically 1, never more than the cap).
      const meterRoom = meter ? Math.max(0, meter.remaining - meter.mandatoryReserve) : Number.POSITIVE_INFINITY;
      const hopCap = Math.min(MARKET_REQUEST_COSTS.candidatePageMaxHops, budget.remaining, meterRoom);

      if (hopCap < 1) {
        evidenceCapped = true;

        return { ok: false, reason: "fetch_failed", failure: "fetch_request_headroom" };
      }

      const hopBudget: FetchBudget = { remaining: hopCap };
      const result = await inner.fetchCandidatePage({ ...params, budget: hopBudget, maxRedirects: Math.min(params.maxRedirects, 1) });
      const spent = hopCap - hopBudget.remaining;

      if (spent > 0 && !budget.reserve(spent)) {
        overrun = true;
      }

      return result;
    },

    matchCandidate: async (shopeeTitle, candidateTitle, query, options) => {
      // Only an ambiguous title can reach DeepSeek; HIGH/LOW are decided locally for free.
      const ambiguous = classifyRetailCandidateMatch(candidateTitle, query).confidence === "MEDIUM";

      if (ambiguous && !charge(MARKET_REQUEST_COSTS.ambiguousCandidateMatch)) {
        return { accepted: false, identityConfidence: "LOW", aiOutcome: "UNAVAILABLE", reason: "Optional evidence allowance used up — match skipped." };
      }

      return inner.matchCandidate(shopeeTitle, candidateTitle, query, options);
    },
  });

  return {
    provider,
    state: {
      get limit() {
        return budget.limit;
      },
      get used() {
        return budget.used;
      },
      get remaining() {
        return budget.remaining;
      },
      get evidenceCapped() {
        return evidenceCapped;
      },
      get overrun() {
        return overrun;
      },
    },
  };
}
