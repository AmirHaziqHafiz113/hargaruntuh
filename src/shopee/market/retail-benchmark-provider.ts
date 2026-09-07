/**
 * The NEW default `MalaysiaMarketPriceProvider`: cache-first, retailer-native
 * acquisition next, broad Brave URL discovery LAST. Never mixes discovery/
 * acquisition/benchmarking (task's own explicit instruction) — this
 * module's only job is turning RAW candidates (on-demand-retail-
 * acquisition.ts's sitemap/known-page candidates, and separately Brave-
 * discovered URLs once fetched+verified) into ACCEPTED
 * `MarketPriceObservation`s (via retail-matching.ts's identity gate) and
 * merging them with whatever Cheapskit already had
 * (existing-data-provider.ts, untouched). The actual benchmark arithmetic
 * (median/lowest/confidence) still happens exactly once, downstream, in
 * benchmark.ts — never here, never modified.
 *
 * Composition order (task section 8), each stage skipped once the previous
 * one already reached MIN_CREDIBLE_OBSERVATIONS credible observations:
 *   A. existing recent market observations (existing-data-provider.ts)
 *   B+C. known Cheapskit retailer/product pages + retailer sitemap
 *        acquisition (on-demand-retail-acquisition.ts, UNCHANGED)
 *   D. Brave broad URL discovery — ONLY when A+B+C were still insufficient
 *   E. fetch/verify each Brave candidate (retail-fetch.ts's
 *      fetchAndExtractRetailProduct, the SAME primitive B+C already use) —
 *      a search snippet is NEVER trusted as a price; see
 *      brave/brave-retail-url-discovery.ts's own doc for why.
 *   F. benchmark (benchmark.ts, untouched, downstream of this module)
 *
 * Cache/reuse (task section 10/19): existing Cheapskit observations are
 * always checked FIRST; each further stage only runs when evidence is still
 * insufficient. No new schema/migration anywhere in this file.
 */

import "server-only";

import type { FetchBudget } from "@/ingestion/adapters/web-crawl/discovery/fetch";
import { DEFAULT_DISCOVERY_LIMITS } from "@/ingestion/adapters/web-crawl/discovery/config";

import { createBraveRetailUrlDiscoveryProvider } from "./brave/brave-retail-url-discovery";
import { classifyRetailDomainCredibility } from "./brave/domain-credibility";
import { verifyUnknownRetailerCandidate } from "./brave/unknown-retailer-verification";
import { fetchExistingCheapskitMarketObservations } from "./existing-data-provider";
import { listActiveRetailerSources, createOnDemandRetailAcquisitionProvider } from "./on-demand-retail-acquisition";
import { matchRetailCandidate } from "./retail-matching";
import { fetchAndExtractRetailProduct } from "./retail-fetch";
import type { MalaysiaRetailAcquisitionProvider, RetailAcquisitionQuery, RetailCandidate } from "./retail-types";
import type { RetailUrlDiscoveryProvider } from "./retail-url-discovery-types";
import type { IdentityConfidence, MalaysiaMarketPriceProvider, MarketEvidenceSourceType, MarketPriceObservation, MarketPriceProviderResult, MarketPriceQuery } from "./types";

/** Mirrors benchmark.ts's own HIGH-confidence retailer-count threshold — once any stage already clears this bar, the NEXT (more expensive) stage would only add cost for no benchmark-quality improvement (task section 9: "Stop retail acquisition once: 3 credible independent retailer observations have been verified"). */
const MIN_CREDIBLE_OBSERVATIONS = 3;

const BRAVE_FETCH_BUDGET = 20;

function isCredible(observation: MarketPriceObservation): boolean {
  return observation.identityConfidence !== "LOW";
}

/**
 * The accepted-observation gate (task section 7/12): merchant, exact URL,
 * current price, MYR-normalized currency untouched here (benchmark.ts
 * already treats price as MYR-denominated, matching every other provider),
 * availability, timestamp, and identity confidence are all required — no
 * URL means this candidate can never become an observation, checked here
 * explicitly rather than only relying on an upstream layer never producing
 * one.
 */
function toObservation(candidate: RetailCandidate, identityConfidence: IdentityConfidence, sourceType: MarketEvidenceSourceType): MarketPriceObservation | null {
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
    sourceType,
    observedAt: candidate.capturedAt,
    identityConfidence,
  };
}

/** "machines.com.my" -> "Machines" — a best-effort display name for a Brave-discovered domain that was never onboarded as a named retailer. Deliberately simple: this is transparency/display context only, never used for identity matching or credibility classification (both work from the raw hostname). */
function deriveMerchantNameFromDomain(domain: string): string {
  const withoutWww = domain.replace(/^www\./, "");
  const firstLabel = withoutWww.split(".")[0] ?? withoutWww;

  return firstLabel.length > 0 ? firstLabel.charAt(0).toUpperCase() + firstLabel.slice(1) : domain;
}

export interface RetailBenchmarkProviderDependencies {
  /** Injectable for tests. Defaults to the real cache read (existing-data-provider.ts), untouched. */
  fetchCached?: (query: MarketPriceQuery) => Promise<MarketPriceProviderResult>;
  /** Injectable for tests. Defaults to the real on-demand (known-page + sitemap) acquisition provider, untouched. */
  acquisitionProvider?: MalaysiaRetailAcquisitionProvider;
  /** Injectable for tests. Defaults to the real deterministic+AI matcher. */
  matchCandidate?: typeof matchRetailCandidate;
  /** Injectable for tests. Defaults to the real Brave-backed URL discovery provider. */
  urlDiscoveryProvider?: RetailUrlDiscoveryProvider;
  /** Injectable for tests. Defaults to the real bounded fetch+extract primitive (retail-fetch.ts). */
  fetchCandidatePage?: typeof fetchAndExtractRetailProduct;
  /** Injectable for tests. Defaults to the real "already onboarded via Retailer Scout" hostname read. */
  listKnownRetailerHostnames?: () => Promise<ReadonlySet<string>>;
}

async function defaultKnownRetailerHostnames(): Promise<ReadonlySet<string>> {
  const sources = await listActiveRetailerSources();

  return new Set(sources.map((source) => source.hostname));
}

/**
 * Creates the combined cache -> sitemap-acquisition -> Brave-discovery
 * provider. `query.brand` and `query.model` must both be present for any
 * live stage to run at all — without them there is nothing concrete to
 * search for (the caller, market-qualify.ts, already never reaches this
 * provider at all when product-identity confidence is LOW, so this is only
 * ever a defensive guard, not the primary gate).
 */
export function createMalaysiaRetailBenchmarkProvider(deps: RetailBenchmarkProviderDependencies = {}): MalaysiaMarketPriceProvider {
  const fetchCached = deps.fetchCached ?? fetchExistingCheapskitMarketObservations;
  const acquisitionProvider = deps.acquisitionProvider ?? createOnDemandRetailAcquisitionProvider();
  const matchCandidate = deps.matchCandidate ?? matchRetailCandidate;
  const urlDiscoveryProvider = deps.urlDiscoveryProvider ?? createBraveRetailUrlDiscoveryProvider();
  const fetchCandidatePage = deps.fetchCandidatePage ?? fetchAndExtractRetailProduct;
  const listKnownRetailerHostnames = deps.listKnownRetailerHostnames ?? defaultKnownRetailerHostnames;

  return {
    providerName: "malaysia-retail-benchmark",

    async fetchObservations(query: MarketPriceQuery): Promise<MarketPriceProviderResult> {
      const cached = await fetchCached(query);
      const observations: MarketPriceObservation[] = [...cached.observations];
      const existingUrls = new Set(observations.map((observation) => observation.url));
      const credibleCount = () => observations.filter(isCredible).length;

      // Stage A already sufficient (task section 10/19: "only search when
      // evidence is insufficient" / "if 3 credible recent retail
      // observations already exist, DO NOT call Brave").
      if (credibleCount() >= MIN_CREDIBLE_OBSERVATIONS) {
        return { observations };
      }

      if (!query.brand || !query.model) {
        return { observations };
      }

      const acquisitionQuery: RetailAcquisitionQuery = {
        brand: query.brand,
        model: query.model,
        modelNumber: query.modelNumber ?? null,
        variant: query.variant ?? null,
        category: query.category ?? null,
        searchName: `${query.brand} ${query.model}`.trim().toLowerCase(),
      };

      const shopeeTitle = query.shopeeTitle ?? acquisitionQuery.searchName;

      // Stage B+C — retailer-native (known-page + sitemap) acquisition,
      // entirely unchanged.
      try {
        const acquired = (await acquisitionProvider.acquireCandidates(acquisitionQuery)).candidates;

        for (const candidate of acquired) {
          if (existingUrls.has(candidate.url)) {
            continue;
          }

          const decision = await matchCandidate(shopeeTitle, candidate.title, acquisitionQuery);

          if (!decision.accepted) {
            continue;
          }

          const observation = toObservation(candidate, decision.identityConfidence, "ESTABLISHED_RETAILER");

          if (observation) {
            observations.push(observation);
            existingUrls.add(observation.url);
          }
        }
      } catch (error) {
        // Acquisition is an enhancement on top of whatever cache already
        // had — never a hard dependency the whole benchmark can be broken
        // by (same fail-open convention as existing-data-provider.ts).
        console.error("[shopee-retail-benchmark] retailer-native acquisition failed:", error);
      }

      // Stage D+E — broad Brave discovery, ONLY when A+B+C were still
      // insufficient (task section 8/19).
      if (credibleCount() >= MIN_CREDIBLE_OBSERVATIONS) {
        return { observations };
      }

      try {
        const discovered = (await urlDiscoveryProvider.discoverCandidateUrls(acquisitionQuery)).candidates;
        const knownRetailerHostnames = await listKnownRetailerHostnames();
        const budget: FetchBudget = { remaining: BRAVE_FETCH_BUDGET };

        for (const discoveredUrl of discovered) {
          if (credibleCount() >= MIN_CREDIBLE_OBSERVATIONS) {
            break;
          }

          if (existingUrls.has(discoveredUrl.url) || budget.remaining <= 0) {
            continue;
          }

          // A search snippet is NEVER evidence (task section 7) — the
          // candidate URL is fetched and re-extracted for real, exactly the
          // same way Stage B+C already verifies its own candidates.
          const fetched = await fetchCandidatePage({
            url: discoveredUrl.url,
            hostname: discoveredUrl.domain,
            merchantName: deriveMerchantNameFromDomain(discoveredUrl.domain),
            budget,
            timeoutMs: DEFAULT_DISCOVERY_LIMITS.requestTimeoutMs,
            maxRedirects: DEFAULT_DISCOVERY_LIMITS.maxRedirects,
            maxResponseBytes: DEFAULT_DISCOVERY_LIMITS.maxResponseBytes,
          });

          if (!fetched.ok) {
            continue;
          }

          const decision = await matchCandidate(shopeeTitle, fetched.candidate.title, acquisitionQuery);

          if (!decision.accepted) {
            continue;
          }

          const credibility = classifyRetailDomainCredibility({ url: fetched.candidate.url, brand: query.brand, knownRetailerHostnames });

          let sourceType: MarketEvidenceSourceType;

          if (credibility === "OFFICIAL_BRAND" || credibility === "KNOWN_RETAILER") {
            // Both map to the SAME existing, truthful evidence type —
            // AUTHORIZED_RETAILER — for their CURRENT selling price.
            // Deliberately NEVER OFFICIAL_MY_RRP: the brand's own domain
            // selling at its own current price is not the same claim as an
            // explicitly labelled RRP/SRP/MSRP, and this pipeline cannot
            // currently distinguish the two (see domain-credibility.ts's own
            // doc) — officialRrp is intentionally never populated from a
            // Brave-discovered candidate, a documented limitation rather
            // than a fabricated fact.
            sourceType = "AUTHORIZED_RETAILER";
          } else {
            // UNKNOWN_RETAILER is NOT automatically trusted, but is NOT
            // automatically discarded either — it must clear every
            // deterministic verification check (HTTPS, product-shaped URL,
            // MYR price, in-stock, corroborated commerce-page confirmation,
            // HIGH-confidence identity, not a generic hosted-store platform)
            // before becoming a VERIFIED_UNKNOWN_RETAILER observation, a
            // deliberately LOWER-trust tier (see benchmark.ts's own doc for
            // how confidence weighting reflects that).
            const verification = verifyUnknownRetailerCandidate({
              url: fetched.candidate.url,
              title: fetched.candidate.title,
              currency: fetched.candidate.currency,
              availability: fetched.candidate.availability,
              pageConfirmation: fetched.candidate.pageConfirmation,
              identityConfidence: decision.identityConfidence,
            });

            if (!verification.qualifies) {
              continue;
            }

            sourceType = "VERIFIED_UNKNOWN_RETAILER";
          }

          const observation = toObservation(fetched.candidate, decision.identityConfidence, sourceType);

          if (observation) {
            observations.push(observation);
            existingUrls.add(observation.url);
          }
        }
      } catch (error) {
        console.error("[shopee-retail-benchmark] Brave broad discovery failed:", error);
      }

      return { observations };
    },
  };
}
