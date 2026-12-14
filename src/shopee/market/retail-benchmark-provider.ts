/**
 * The NEW default `MalaysiaMarketPriceProvider`: cache-first, retailer-native
 * acquisition next, broad Tavily URL discovery LAST. Never mixes discovery/
 * acquisition/benchmarking (task's own explicit instruction) — this
 * module's only job is turning RAW candidates (on-demand-retail-
 * acquisition.ts's sitemap/known-page candidates, and separately Tavily-
 * discovered URLs once fetched+verified) into ACCEPTED
 * `MarketPriceObservation`s (via retail-matching.ts's identity gate) and
 * merging them with whatever Cheapskit already had
 * (existing-data-provider.ts, untouched). The actual benchmark arithmetic
 * (median/lowest/confidence) still happens exactly once, downstream, in
 * benchmark.ts — never here, never modified.
 *
 * Composition order (task section 10), each stage skipped once the previous
 * one already reached MIN_CREDIBLE_OBSERVATIONS credible observations:
 *   A. existing recent market observations (existing-data-provider.ts)
 *   B+C. known Cheapskit retailer/product pages + retailer sitemap
 *        acquisition (on-demand-retail-acquisition.ts, UNCHANGED)
 *   B0. cost-optimization (task Part B section 13/14): retailer URLs
 *       previously ACCEPTED as evidence for THIS exact product
 *       (query.knownRetailerUrls, market/known-retailer-urls.ts) — fetched
 *       and re-verified via the SAME fetchVerifyAndAcceptCandidates Tavily
 *       candidates use below, tried before ever spending a Tavily search.
 *   D. Tavily query #1 — ONLY when A+B0+B+C were still insufficient
 *   E. fetch/verify query #1's candidates (retail-fetch.ts's
 *      fetchAndExtractRetailProduct, the SAME primitive B+C already use) —
 *      a search snippet is NEVER trusted as a price; see
 *      tavily/tavily-retail-url-discovery.ts's own doc for why.
 *   F. Tavily query #2 — ONLY when D+E were STILL insufficient (cost
 *      control: Tavily's free tier is credit-metered, so query #2 is never
 *      spent unnecessarily).
 *   G. fetch/verify query #2's candidates, same as E.
 *   H. benchmark (benchmark.ts, untouched, downstream of this module)
 *
 * Cache/reuse (task section 15): existing Cheapskit observations are
 * always checked FIRST; each further stage only runs when evidence is still
 * insufficient. No new schema/migration anywhere in this file.
 */

import "server-only";

import type { FetchBudget } from "@/ingestion/adapters/web-crawl/discovery/fetch";
import { DEFAULT_DISCOVERY_LIMITS } from "@/ingestion/adapters/web-crawl/discovery/config";

import { logCostOptimization } from "../cost-optimization-log";
import { classifyRetailDomainCredibility } from "./retail-discovery/domain-credibility";
import { computeCandidateIdentityFingerprint, computeSourceIdentityFingerprint } from "./identity-fingerprint";
import {
  logAcceptedObservation,
  logCandidateOutcome,
  logMarketDiscoverySummary,
  toDiscoveryFinalReason,
  type CandidateRejectionReason,
} from "./retail-discovery/diagnostics";
import { verifyUnknownRetailerCandidate, type IdentityResolution } from "./retail-discovery/unknown-retailer-verification";
import { buildCompactProductPhrase, createTavilyRetailUrlDiscoveryProvider } from "./tavily/tavily-retail-url-discovery";
import { fetchExistingCheapskitMarketObservations } from "./existing-data-provider";
import { listActiveRetailerSources, createOnDemandRetailAcquisitionProvider } from "./on-demand-retail-acquisition";
import { explainLowIdentity, matchRetailCandidate, type AiMatchOutcome } from "./retail-matching";
import { fetchAndExtractRetailProduct } from "./retail-fetch";
import type { MalaysiaRetailAcquisitionProvider, RetailAcquisitionQuery, RetailCandidate } from "./retail-types";
import type { DiscoveredUrlCandidate, RetailUrlDiscoveryProvider } from "./retail-url-discovery-types";
import type { IdentityConfidence, MalaysiaMarketPriceProvider, MarketEvidenceSourceType, MarketPriceObservation, MarketPriceProviderResult, MarketPriceQuery } from "./types";

/** Mirrors benchmark.ts's own HIGH-confidence retailer-count threshold — once any stage already clears this bar, the NEXT (more expensive) stage would only add cost for no benchmark-quality improvement (task section 5: "ONLY execute Query 2 if evidence is still insufficient"). */
const MIN_CREDIBLE_OBSERVATIONS = 3;

const TAVILY_FETCH_BUDGET = 20;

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
function toObservation(
  candidate: RetailCandidate,
  identityConfidence: IdentityConfidence,
  sourceType: MarketEvidenceSourceType,
  matchDecision?: { aiOutcome: string; sourceIdentityFingerprint: string }
): MarketPriceObservation | null {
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
    // Cost-optimization (task Part B section 16): only ever set for a
    // MEDIUM, AI-resolved match (aiOutcome !== "NOT_USED") — a deterministic
    // HIGH match has no AI decision to cache at all.
    ...(matchDecision ? { aiOutcome: matchDecision.aiOutcome, sourceIdentityFingerprint: matchDecision.sourceIdentityFingerprint } : {}),
  };
}

/** "machines.com.my" -> "Machines" — a best-effort display name for a Tavily-discovered domain that was never onboarded as a named retailer. Deliberately simple: this is transparency/display context only, never used for identity matching or credibility classification (both work from the raw hostname). */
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
  /** Injectable for tests. Defaults to the real Tavily-backed URL discovery provider. */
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

interface FetchAndAcceptContext {
  fetchCandidatePage: typeof fetchAndExtractRetailProduct;
  matchCandidate: typeof matchRetailCandidate;
  shopeeTitle: string;
  acquisitionQuery: RetailAcquisitionQuery;
  brand: string | null;
  knownRetailerHostnames: ReadonlySet<string>;
  budget: FetchBudget;
  existingUrls: Set<string>;
  observations: MarketPriceObservation[];
  credibleCount: () => number;
  /** Which discovery pass this is — surfaced in diagnostics only (task section 4), e.g. "tavily_query_1". */
  stage: string;
}

/** Maps retail-fetch.ts's own failure reasons to the stable, log-safe vocabulary (task section 4). */
function fetchFailureReasonCode(reason: "fetch_failed" | "not_a_product" | "no_price"): CandidateRejectionReason {
  switch (reason) {
    case "fetch_failed":
      return "FETCH_FAILED";
    case "not_a_product":
      return "NOT_PRODUCT_PAGE";
    case "no_price":
      return "NO_PRICE";
    default:
      return "EXTRACTION_FAILED";
  }
}

/** The FINAL identity-acceptance signal (task section 2) — never re-derived by any downstream gate. */
function identityResolutionFromDecision(decision: Awaited<ReturnType<typeof matchRetailCandidate>>): IdentityResolution {
  return decision.identityConfidence === "HIGH" ? "DETERMINISTIC_HIGH" : "AI_CONFIRMED_SAME_PRODUCT";
}

export interface FetchAndAcceptSummary {
  accepted: number;
  rejected: number;
  /** True when the shared fetch budget ran dry before every discovered URL could even be attempted — a distinct outcome from "every candidate was individually rejected" (task section 10: NETWORK_BUDGET_EXHAUSTED). */
  budgetExhausted: boolean;
  /** The most recent rejection reason seen this call, or null if nothing was ever rejected (e.g. discovered was empty, or everything was accepted). Feeds the coarser discovery-summary log's `finalReason` (see toDiscoveryFinalReason, diagnostics.ts). */
  lastRejectionReason: CandidateRejectionReason | null;
}

/**
 * Fetches, matches, classifies, and (if it qualifies) accepts each
 * discovered URL in order — shared between the query #1 and query #2
 * stages below so the same rules apply identically to both (task: "Do not
 * duplicate benchmark logic" — this is the one place the fetch/verify/
 * classify/accept sequence lives, not two copies). Returns a summary the
 * caller uses for the discovery-level diagnostic log (task Part B section
 * 10) — never changes what gets accepted/rejected, purely observational.
 */
async function fetchVerifyAndAcceptCandidates(discovered: DiscoveredUrlCandidate[], ctx: FetchAndAcceptContext): Promise<FetchAndAcceptSummary> {
  let accepted = 0;
  let rejected = 0;
  let budgetExhausted = false;
  let lastRejectionReason: CandidateRejectionReason | null = null;

  function reject(reason: CandidateRejectionReason): void {
    rejected += 1;
    lastRejectionReason = reason;
  }

  for (const discoveredUrl of discovered) {
    if (ctx.credibleCount() >= MIN_CREDIBLE_OBSERVATIONS) {
      break;
    }

    if (ctx.existingUrls.has(discoveredUrl.url)) {
      continue;
    }

    if (ctx.budget.remaining <= 0) {
      budgetExhausted = true;
      continue;
    }

    // A search snippet is NEVER evidence (task section 9) — the candidate
    // URL is fetched and re-extracted for real, exactly the same way Stage
    // B+C already verifies its own candidates.
    const fetched = await ctx.fetchCandidatePage({
      url: discoveredUrl.url,
      hostname: discoveredUrl.domain,
      merchantName: deriveMerchantNameFromDomain(discoveredUrl.domain),
      budget: ctx.budget,
      timeoutMs: DEFAULT_DISCOVERY_LIMITS.requestTimeoutMs,
      maxRedirects: DEFAULT_DISCOVERY_LIMITS.maxRedirects,
      maxResponseBytes: DEFAULT_DISCOVERY_LIMITS.maxResponseBytes,
    });

    if (!fetched.ok) {
      const reason = fetchFailureReasonCode(fetched.reason);

      logCandidateOutcome({ domain: discoveredUrl.domain, stage: ctx.stage, outcome: "rejected", reason, pricePresent: false, detail: fetched.failure });
      reject(reason);
      continue;
    }

    const decision = await ctx.matchCandidate(ctx.shopeeTitle, fetched.candidate.title, ctx.acquisitionQuery);

    if (!decision.accepted) {
      const reason: CandidateRejectionReason =
        decision.identityConfidence === "LOW" && decision.aiOutcome === "NOT_USED"
          ? "IDENTITY_LOW"
          : decision.aiOutcome === "DIFFERENT_PRODUCT"
            ? "AI_DIFFERENT_PRODUCT"
            : decision.aiOutcome === "UNAVAILABLE"
              ? "AI_UNAVAILABLE"
              : "AI_UNCERTAIN";

      logCandidateOutcome({
        domain: discoveredUrl.domain,
        stage: ctx.stage,
        outcome: "rejected",
        reason,
        identityConfidence: decision.identityConfidence,
        aiMatch: decision.aiOutcome,
        pageConfirmation: fetched.candidate.pageConfirmation,
        pricePresent: true,
        availability: fetched.candidate.availability,
        detail: reason === "IDENTITY_LOW" ? explainLowIdentity(fetched.candidate.title, ctx.acquisitionQuery) : undefined,
      });
      reject(reason);
      continue;
    }

    const credibility = classifyRetailDomainCredibility({ url: fetched.candidate.url, brand: ctx.brand, knownRetailerHostnames: ctx.knownRetailerHostnames });

    let sourceType: MarketEvidenceSourceType;
    let identityResolution: IdentityResolution;

    if (credibility === "OFFICIAL_BRAND" || credibility === "KNOWN_RETAILER") {
      // Both map to the SAME existing, truthful evidence type —
      // AUTHORIZED_RETAILER — for their CURRENT selling price. Deliberately
      // NEVER OFFICIAL_MY_RRP: the brand's own domain selling at its own
      // current price is not the same claim as an explicitly labelled
      // RRP/SRP/MSRP, and this pipeline cannot currently distinguish the
      // two (see domain-credibility.ts's own doc) — officialRrp is
      // intentionally never populated from a discovered candidate, a
      // documented limitation rather than a fabricated fact. The observation
      // below is built from `fetched.candidate` — the page's OWN
      // freshly-extracted current price, NEVER the Tavily search snippet
      // (task Part B section 12: "do not trust Tavily snippet price").
      sourceType = "AUTHORIZED_RETAILER";
      identityResolution = identityResolutionFromDecision(decision);
    } else {
      // UNKNOWN_RETAILER is NOT automatically trusted, but is NOT
      // automatically discarded either — it must clear every deterministic
      // verification check (HTTPS, product-shaped URL, MYR price, in-stock,
      // corroborated commerce-page confirmation, an ACCEPTED identity —
      // deterministic HIGH or AI-confirmed SAME_PRODUCT, see
      // unknown-retailer-verification.ts's own incident doc — and not a
      // generic hosted-store platform) before becoming a
      // VERIFIED_UNKNOWN_RETAILER observation, a deliberately LOWER-trust
      // tier (see benchmark.ts's own doc for how confidence weighting
      // reflects that).
      const verification = verifyUnknownRetailerCandidate({
        url: fetched.candidate.url,
        title: fetched.candidate.title,
        currency: fetched.candidate.currency,
        availability: fetched.candidate.availability,
        pageConfirmation: fetched.candidate.pageConfirmation,
        identityConfidence: decision.identityConfidence,
        aiOutcome: decision.aiOutcome,
      });

      if (!verification.qualifies) {
        const reason = verification.reasonCode ?? "UNKNOWN_RETAILER_VERIFICATION_FAILED";

        logCandidateOutcome({
          domain: discoveredUrl.domain,
          stage: ctx.stage,
          outcome: "rejected",
          reason,
          identityConfidence: decision.identityConfidence,
          aiMatch: decision.aiOutcome,
          pageConfirmation: fetched.candidate.pageConfirmation,
          pricePresent: true,
          availability: fetched.candidate.availability,
          credibility: "UNKNOWN_RETAILER",
        });
        reject(reason);
        continue;
      }

      sourceType = "VERIFIED_UNKNOWN_RETAILER";
      identityResolution = verification.identityResolution ?? identityResolutionFromDecision(decision);
    }

    const observation = toObservation(
      fetched.candidate,
      decision.identityConfidence,
      sourceType,
      decision.aiOutcome !== "NOT_USED"
        ? { aiOutcome: decision.aiOutcome, sourceIdentityFingerprint: computeSourceIdentityFingerprint(ctx.acquisitionQuery) }
        : undefined
    );

    if (observation) {
      ctx.observations.push(observation);
      ctx.existingUrls.add(observation.url);
      accepted += 1;

      logCandidateOutcome({
        domain: discoveredUrl.domain,
        stage: ctx.stage,
        outcome: "accepted",
        identityConfidence: decision.identityConfidence,
        aiMatch: decision.aiOutcome,
        pageConfirmation: fetched.candidate.pageConfirmation,
        pricePresent: true,
        availability: fetched.candidate.availability,
        credibility,
      });
      logAcceptedObservation({ domain: discoveredUrl.domain, sourceType, price: observation.price, identityResolution });
    } else {
      reject("EXTRACTION_FAILED");
    }
  }

  return { accepted, rejected, budgetExhausted, lastRejectionReason };
}

/**
 * Creates the combined cache -> sitemap-acquisition -> Tavily-discovery
 * provider. A live stage needs EITHER `query.brand` (curated, known-brand
 * identity) OR `query.possibleBrand` (product-identity.ts's best-effort,
 * discovery-eligible guess for an unrecognised brand — production bug fix:
 * "KNOWN_BRANDS must not become a whitelist for market discovery") —
 * without either, there is nothing concrete to search for at all. The
 * caller (market-qualify.ts) already never reaches this provider when
 * neither a known brand NOR discovery-eligibility applies, so the check
 * here is only ever a defensive guard, not the primary gate.
 */
export function createMalaysiaRetailBenchmarkProvider(deps: RetailBenchmarkProviderDependencies = {}): MalaysiaMarketPriceProvider {
  const fetchCached = deps.fetchCached ?? fetchExistingCheapskitMarketObservations;
  const acquisitionProvider = deps.acquisitionProvider ?? createOnDemandRetailAcquisitionProvider();
  const matchCandidate = deps.matchCandidate ?? matchRetailCandidate;
  const urlDiscoveryProvider = deps.urlDiscoveryProvider ?? createTavilyRetailUrlDiscoveryProvider();
  const fetchCandidatePage = deps.fetchCandidatePage ?? fetchAndExtractRetailProduct;
  const listKnownRetailerHostnames = deps.listKnownRetailerHostnames ?? defaultKnownRetailerHostnames;

  return {
    providerName: "malaysia-retail-benchmark",

    async fetchObservations(query: MarketPriceQuery): Promise<MarketPriceProviderResult> {
      const cached = await fetchCached(query);
      const observations: MarketPriceObservation[] = [...cached.observations];
      const existingUrls = new Set(observations.map((observation) => observation.url));
      const credibleCount = () => observations.filter(isCredible).length;

      // Stage A already sufficient (task section 15: "if 3 credible recent
      // retail observations already exist, DO NOT call Tavily").
      if (credibleCount() >= MIN_CREDIBLE_OBSERVATIONS) {
        return { observations };
      }

      // Production bug fix ("KNOWN_BRANDS must not become a whitelist for
      // market discovery"): when the CURATED brand is unknown, fall back to
      // `possibleBrand`/`possibleModel` — product-identity.ts's own
      // best-effort, UNVERIFIED guess from the title's distinctive tokens,
      // already gated upstream (market-qualify.ts) by
      // `identity.discoveryEligible` so a genuinely generic title never
      // reaches here at all. Using EITHER source uniformly below means
      // buildCompactProductPhrase (tavily/tavily-retail-url-discovery.ts)
      // and the on-demand acquisition provider need no changes of their
      // own — they already just consume whatever `brand`/`model` this
      // query carries, regardless of provenance.
      const effectiveBrand = query.brand ?? query.possibleBrand ?? null;
      const effectiveModel = query.model ?? query.possibleModel ?? null;

      if (!effectiveBrand) {
        return { observations };
      }

      const acquisitionQuery: RetailAcquisitionQuery = {
        brand: effectiveBrand,
        model: effectiveModel,
        modelNumber: query.modelNumber ?? null,
        variant: query.variant ?? null,
        category: query.category ?? null,
        searchName: `${effectiveBrand} ${effectiveModel ?? ""}`.trim().toLowerCase(),
      };

      const shopeeTitle = query.shopeeTitle ?? acquisitionQuery.searchName;

      // Hoisted above Stage B+C (unchanged logic below, just declared
      // earlier) so Stage B0 — known retailer URL reuse, task Part B
      // section 13/14 — can use the SAME fetch/verify context Tavily's own
      // stages D/F already share, rather than a second copy.
      const knownRetailerHostnames = await listKnownRetailerHostnames();
      const budget: FetchBudget = { remaining: TAVILY_FETCH_BUDGET };
      const baseFetchContext = {
        fetchCandidatePage,
        matchCandidate,
        shopeeTitle,
        acquisitionQuery,
        brand: effectiveBrand,
        knownRetailerHostnames,
        budget,
        existingUrls,
        observations,
        credibleCount,
      };

      // Logged once here rather than re-derived per query — the same short,
      // compact identity phrase Tavily's own query text is built from (task
      // Part B section 10: "query=<safe compact product identity>"), never
      // the raw Shopee SEO title.
      const compactQueryIdentity = buildCompactProductPhrase(acquisitionQuery);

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

          const observation = toObservation(
            candidate,
            decision.identityConfidence,
            "ESTABLISHED_RETAILER",
            decision.aiOutcome !== "NOT_USED"
              ? { aiOutcome: decision.aiOutcome, sourceIdentityFingerprint: computeSourceIdentityFingerprint(acquisitionQuery) }
              : undefined
          );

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

      // Stage B0 — previously-accepted retailer URLs for THIS exact
      // product (task Part B section 13/14), tried BEFORE ever spending a
      // Tavily search. Reuses fetchVerifyAndAcceptCandidates VERBATIM — the
      // same fetch/verify/classify/accept sequence Tavily candidates go
      // through below — so a reused URL gets exactly the same scrutiny a
      // freshly-discovered one would; "this URL was previously useful" is
      // never trusted as "this price is still true" on its own.
      if (credibleCount() < MIN_CREDIBLE_OBSERVATIONS && query.knownRetailerUrls && query.knownRetailerUrls.length > 0) {
        const knownCandidates: DiscoveredUrlCandidate[] = query.knownRetailerUrls
          .filter((known) => !existingUrls.has(known.url))
          .map((known) => {
            let domain = known.merchantName || known.url;

            try {
              domain = new URL(known.url).hostname;
            } catch {
              // Malformed stored URL — keep the best-effort label above;
              // the fetch step below will simply fail/reject it like any
              // other bad candidate, never thrown.
            }

            return { title: known.merchantName, url: known.url, domain, discoveredAt: new Date().toISOString() };
          });

        if (knownCandidates.length > 0) {
          // Cost-optimization (task Part B section 16): a known URL whose
          // stored (source, candidate-title) identity pair was previously
          // AI-resolved lets matchCandidate skip a SECOND DeepSeek call for
          // the exact same ambiguous pair — the fresh fetch above still
          // re-verifies price/availability/identity-shape in full; only the
          // DeepSeek step itself is what's reused, and only when it was
          // MEDIUM (a deterministic HIGH/LOW is always recomputed fresh,
          // it's free either way).
          const AI_MATCH_OUTCOMES: readonly string[] = ["SAME_PRODUCT", "DIFFERENT_PRODUCT", "UNCERTAIN", "UNAVAILABLE"];

          const knownMatchCache = (sourceFingerprint: string, candidateFingerprint: string): AiMatchOutcome | null => {
            for (const known of query.knownRetailerUrls ?? []) {
              if (
                known.sourceIdentityFingerprint === sourceFingerprint &&
                known.aiOutcome &&
                AI_MATCH_OUTCOMES.includes(known.aiOutcome) &&
                known.productTitle &&
                computeCandidateIdentityFingerprint(known.productTitle) === candidateFingerprint
              ) {
                return known.aiOutcome as AiMatchOutcome;
              }
            }

            return null;
          };

          const cachedMatchCandidate: typeof matchCandidate = (shopeeTitleArg, candidateTitleArg, queryArg, matchOptions = {}) =>
            matchCandidate(shopeeTitleArg, candidateTitleArg, queryArg, { ...matchOptions, matchCache: knownMatchCache });

          const summary = await fetchVerifyAndAcceptCandidates(knownCandidates, {
            ...baseFetchContext,
            matchCandidate: cachedMatchCandidate,
            stage: "known_retailer_urls",
          });

          logMarketDiscoverySummary({
            query: compactQueryIdentity,
            provider: "known_retailer_urls",
            resultCount: knownCandidates.length,
            acceptedCandidateCount: summary.accepted,
            rejectedCandidateCount: summary.rejected,
            finalObservationCount: observations.length,
            finalReason:
              summary.accepted > 0
                ? "ACCEPTED"
                : summary.budgetExhausted
                  ? "NETWORK_BUDGET_EXHAUSTED"
                  : toDiscoveryFinalReason(summary.lastRejectionReason),
          });
        }
      }

      // Stage D+E vs F+G — Tavily, ONLY when A+B0+B+C were still
      // insufficient, and query #2 ONLY when query #1 was STILL
      // insufficient (task section 5: cost control for a credit-metered
      // search API).
      if (credibleCount() >= MIN_CREDIBLE_OBSERVATIONS) {
        logCostOptimization("market-discovery", "KNOWN_URLS_SUFFICIENT");
        logCostOptimization("tavily", "SKIPPED_REUSED_SOURCES");

        return { observations };
      }

      try {
        const firstQuery = (await urlDiscoveryProvider.discoverCandidateUrls(acquisitionQuery, { queryIndex: 1 })).candidates;
        const summary = await fetchVerifyAndAcceptCandidates(firstQuery, { ...baseFetchContext, stage: "tavily_query_1" });

        logMarketDiscoverySummary({
          query: compactQueryIdentity,
          provider: "tavily",
          resultCount: firstQuery.length,
          acceptedCandidateCount: summary.accepted,
          rejectedCandidateCount: summary.rejected,
          finalObservationCount: observations.length,
          finalReason:
            summary.accepted > 0
              ? "ACCEPTED"
              : summary.budgetExhausted
                ? "NETWORK_BUDGET_EXHAUSTED"
                : firstQuery.length === 0
                  ? "DOMAIN_FILTERED"
                  : toDiscoveryFinalReason(summary.lastRejectionReason),
        });
      } catch (error) {
        console.error("[shopee-retail-benchmark] Tavily query #1 failed:", error);
      }

      if (credibleCount() >= MIN_CREDIBLE_OBSERVATIONS) {
        return { observations };
      }

      try {
        const secondQuery = (await urlDiscoveryProvider.discoverCandidateUrls(acquisitionQuery, { queryIndex: 2 })).candidates;
        const summary = await fetchVerifyAndAcceptCandidates(secondQuery, { ...baseFetchContext, stage: "tavily_query_2" });

        logMarketDiscoverySummary({
          query: compactQueryIdentity,
          provider: "tavily",
          resultCount: secondQuery.length,
          acceptedCandidateCount: summary.accepted,
          rejectedCandidateCount: summary.rejected,
          finalObservationCount: observations.length,
          finalReason:
            summary.accepted > 0
              ? "ACCEPTED"
              : summary.budgetExhausted
                ? "NETWORK_BUDGET_EXHAUSTED"
                : secondQuery.length === 0
                  ? "DOMAIN_FILTERED"
                  : toDiscoveryFinalReason(summary.lastRejectionReason),
        });
      } catch (error) {
        console.error("[shopee-retail-benchmark] Tavily query #2 failed:", error);
      }

      return { observations };
    },
  };
}
