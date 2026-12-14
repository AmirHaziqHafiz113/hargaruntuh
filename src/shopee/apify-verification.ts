/**
 * Shopee-specific verification for Apify-discovered listings.
 *
 * Apify discovery is only a CANDIDATE source: its rows have passed a cheap,
 * deterministic pre-filter (providers/apify/prefilter.ts) and have been
 * persisted through the normal ingestion pipeline (merchant / product /
 * listing / price_history). Nothing here trusts the seller's own
 * `original_price` as proof of a deal. A listing can only become an ACTIVE
 * deal by passing the SAME Shopee qualification + judging the manual flow
 * uses — runShopeeDealPipeline (market benchmark, passesCheapDealFilter,
 * DeepSeek Shopee market judge) — called with managementSource "automated" so
 * the deal is never recorded as manual.
 *
 * Cost control (two independent hard limits):
 *   1. COUNT: at most MAX_APIFY_SHOPEE_VERIFICATIONS_PER_RUN (1) pipeline calls
 *      per import run, best listed discount first, only for listings that are
 *      new or whose price just moved; the loop stops at the first "AI unavailable".
 *   2. REQUESTS: one Shopee verification can fan out into many Tavily /
 *      retailer-fetch / DeepSeek / Supabase requests, so the whole run is
 *      budgeted with the EXISTING ScheduledInvocationBudget (45, never raised).
 *      The 45 is split, in this order, BEFORE any external call:
 *
 *        base run (ingestion + guard + Apify) .......... APIFY_RUN_BASE_RESERVED_COST
 *        pre-market reads (marketplace ids, snapshot) .. APIFY_VERIFICATION_PRE_MARKET_COST
 *        MANDATORY TAIL (deal lookup, DeepSeek judge,
 *          deal write, outcome write) ................... APIFY_VERIFICATION_TAIL_RESERVED_COST
 *        optional market evidence (whatever is left) ... the bounded market allowance
 *
 *      The tail is reserved FIRST, so optional evidence collection can never
 *      consume the capacity the judge and the deal write need. When the
 *      optional allowance is used up, evidence collection simply stops and the
 *      verification continues with what it has — a completed verification
 *      (judged, weak, or not enough evidence), NOT a deferral. A verification
 *      is deferred (`deferred_budget`) only when the REQUIRED capacity
 *      (pre-market reads + the mandatory tail) is not available —
 *      decided before any external call — and then nothing is called,
 *      activated, or changed; the listing and price history stay.
 *
 * The generic evaluateDeals() sweep deliberately skips the shopee marketplace
 * entirely (src/deals/source-policy.ts), so this is the ONLY way an
 * Apify-discovered Shopee listing gets a deal.
 */

import "server-only";

import { evaluateApifyCandidatePreFilter } from "@/ingestion/adapters/shopee-my/providers/apify/prefilter";
import { buildShopeeProductUrl } from "@/ingestion/adapters/shopee-my/url";
import type { ShopeeCatalogItem } from "@/ingestion/adapters/shopee-my/types";
import type { PersistedIngestionItem } from "@/ingestion/types";

import {
  createScheduledInvocationBudget,
  SCHEDULED_SUBREQUEST_BUDGET_LIMIT,
  type ScheduledInvocationBudget,
} from "@/operations/scheduler/scheduled-invocation-budget";

import { getEnforcingRequestMeter, type InvocationRequestMeter } from "@/lib/observability/request-meter";

import { ACQUISITION_PERSIST_REQUESTS } from "@/intelligence/config";
import { fetchCachedMarketObservations, persistAcceptedObservations } from "@/intelligence/cached-observations";
import { runShopeeDealPipeline } from "./analyze";
import {
  APIFY_RUN_BASE_RESERVED_COST,
  APIFY_VERIFICATION_FIXED_COST,
  APIFY_VERIFICATION_PRE_MARKET_COST,
  APIFY_VERIFICATION_TAIL_RESERVED_COST,
} from "./apify-request-plan";
import { buildApifyVerificationReport, classifyPipelineResult, type ApifyCandidateOutcome, type ApifyShopeeVerificationReport } from "./apify-verification-report";
import { createBoundedMalaysiaRetailBenchmarkProvider, type BoundedRetailBenchmark } from "./market/bounded-retail-benchmark";
import type { AnalyzeShopeeLinkResult, ShopeeManualFactsWithPrice } from "./types";

/** Maximum expensive Shopee verifications per Apify source run. Deliberately 1 for the first production rollout — do not raise without re-deriving the request budget below. */
export const MAX_APIFY_SHOPEE_VERIFICATIONS_PER_RUN = 1;

export { APIFY_RUN_BASE_RESERVED_COST, APIFY_VERIFICATION_FIXED_COST, APIFY_VERIFICATION_PRE_MARKET_COST, APIFY_VERIFICATION_TAIL_RESERVED_COST };

/**
 * Upper bound on the optional market-evidence allowance for ONE verification
 * from a fresh 45-request invocation: what is left after the base run and the
 * fixed costs (45 - 24 - 12 = 9). The real allowance is derived from the
 * budget's remaining capacity at run time and never exceeds this.
 */
export const APIFY_MARKET_BUDGET_PER_VERIFICATION = SCHEDULED_SUBREQUEST_BUDGET_LIMIT - APIFY_RUN_BASE_RESERVED_COST - APIFY_VERIFICATION_FIXED_COST;

export interface ApifyVerificationCandidate {
  item: ShopeeCatalogItem;
  listingId: string;
  created: boolean;
  priceChanged: boolean;
  listedDiscountPercent: number;
}

export interface ApifyVerificationSummary {
  persisted: number;
  eligible: number;
  verified: number;
  strongDeals: number;
  stoppedEarly: boolean;
  /** Candidates NOT verified because the remaining request budget could not fit a useful verification. Their listings/history are kept. */
  deferredForBudget: number;
  /** Verifications whose market evidence was cut short by the budget, so the judge was not called. */
  deferredMidRun: number;
  failedPrefilter: number;
  skippedUnchangedPrice: number;
  /** Pipeline calls started. */
  attempted: number;
  /** Pipeline calls that threw. */
  failed: number;
  /** One operator-code per completed pipeline call. */
  outcomes: ApifyCandidateOutcome[];
  budgetUsed: number;
  budgetLimit: number;
  /** Verifications whose OPTIONAL market evidence stopped at its allowance — informational, not a deferral. */
  evidenceCapped: number;
}

function isCatalogItem(raw: unknown): raw is ShopeeCatalogItem {
  return raw !== null && typeof raw === "object" && "itemId" in raw && "shopId" in raw && "currentPrice" in raw;
}

/**
 * The cheap eligibility gate applied BEFORE any expensive work: the row must
 * (re-)pass the pre-filter, and the listing must be new or have just changed
 * price — an unchanged re-observation has nothing new to verify. Ordered best
 * listed discount first, then capped.
 */
export interface ApifyCandidatePartition {
  /** Every persisted row that passed the gate (unsorted, uncapped). */
  candidates: ApifyVerificationCandidate[];
  /** Catalog rows whose price had not changed and that were not new — nothing new to verify. */
  skippedUnchangedPrice: number;
  /** New/changed rows that failed the (re-checked) pre-filter, plus rows that were not catalog items at all. */
  failedPrefilter: number;
}

/** The selection rule, with the reasons rows were left out counted so the outcome can be explained to an operator. Same rule as always; only counting was added. */
export function partitionApifyVerificationCandidates(persisted: readonly PersistedIngestionItem[]): ApifyCandidatePartition {
  const candidates: ApifyVerificationCandidate[] = [];
  let skippedUnchangedPrice = 0;
  let failedPrefilter = 0;

  for (const entry of persisted) {
    if (!isCatalogItem(entry.raw)) {
      failedPrefilter += 1;
      continue;
    }

    if (!(entry.created || entry.priceChanged)) {
      skippedUnchangedPrice += 1;
      continue;
    }

    const filter = evaluateApifyCandidatePreFilter(entry.raw);

    if (!filter.pass || filter.listedDiscountPercent === null) {
      failedPrefilter += 1;
      continue;
    }

    candidates.push({
      item: entry.raw,
      listingId: entry.listingId,
      created: entry.created,
      priceChanged: entry.priceChanged,
      listedDiscountPercent: filter.listedDiscountPercent,
    });
  }

  return { candidates, skippedUnchangedPrice, failedPrefilter };
}

export function selectApifyVerificationCandidates(
  persisted: readonly PersistedIngestionItem[],
  max: number = MAX_APIFY_SHOPEE_VERIFICATIONS_PER_RUN
): ApifyVerificationCandidate[] {
  const { candidates } = partitionApifyVerificationCandidates(persisted);

  candidates.sort((a, b) => b.listedDiscountPercent - a.listedDiscountPercent);

  return candidates.slice(0, Math.max(0, max));
}

/**
 * Facts for the shared pipeline. `affiliateUrl` is "" (Apify has none): the
 * pipeline's listing persist treats that as absent, and the repository's
 * enrichment-preservation rule keeps any affiliate URL already stored.
 */
export function buildApifyShopeeFacts(item: ShopeeCatalogItem): ShopeeManualFactsWithPrice | null {
  if (typeof item.currentPrice !== "number" || !Number.isFinite(item.currentPrice)) {
    return null;
  }

  return {
    marketplace: "shopee",
    itemId: item.itemId,
    shopId: item.shopId,
    title: item.title,
    canonicalUrl: item.productUrl ?? buildShopeeProductUrl({ shopId: item.shopId, itemId: item.itemId, title: item.title }),
    affiliateUrl: "",
    imageUrl: item.imageUrl ?? null,
    currentPrice: item.currentPrice,
    priceQualifier: "NORMAL",
    referencePrice: typeof item.originalPrice === "number" ? item.originalPrice : null,
    currency: "MYR",
    availability: null,
    shopName: item.shopName,
  };
}

export interface VerifyApifyShopeeCandidatesDeps {
  runPipeline?: typeof runShopeeDealPipeline;
  /** Test-only override of the per-run count cap. Production never passes it. */
  max?: number;
  /** The invocation budget to draw from. Defaults to a fresh 45-request budget for this run. */
  budget?: ScheduledInvocationBudget;
  /** Builds the bounded market provider; tests inject fakes so no Tavily/DeepSeek/fetch ever runs. */
  createBoundedProvider?: (limit: number, tailReserve: number) => BoundedRetailBenchmark;
  /**
   * The invocation's REAL request meter (Cloudflare Workers Free). Defaults to the ambient one.
   * When present, capacity is read from actual fetch counts and the static 45-budget split is not used.
   */
  meter?: InvocationRequestMeter | null;
}

export const APIFY_DEFERRED_REASON = "verification deferred — the reserved request capacity for the judgement was not intact.";

export async function verifyApifyShopeeCandidates(
  persisted: readonly PersistedIngestionItem[],
  deps: VerifyApifyShopeeCandidatesDeps = {}
): Promise<ApifyVerificationSummary> {
  const runPipeline = deps.runPipeline ?? runShopeeDealPipeline;
  const partition = partitionApifyVerificationCandidates(persisted);
  const candidates = selectApifyVerificationCandidates(persisted, deps.max ?? MAX_APIFY_SHOPEE_VERIFICATIONS_PER_RUN);
  const summary: ApifyVerificationSummary = {
    persisted: persisted.length,
    eligible: candidates.length,
    verified: 0,
    strongDeals: 0,
    stoppedEarly: false,
    deferredForBudget: 0,
    deferredMidRun: 0,
    failedPrefilter: partition.failedPrefilter,
    skippedUnchangedPrice: partition.skippedUnchangedPrice,
    attempted: 0,
    failed: 0,
    outcomes: [],
    budgetUsed: 0,
    budgetLimit: 0,
    evidenceCapped: 0,
  };

  const meter = deps.meter === undefined ? getEnforcingRequestMeter() : deps.meter;
  const budget = deps.budget ?? createScheduledInvocationBudget();
  // Static (unmetered) path only: with a real meter the base run is MEASURED, not estimated.
  const baseReserved = meter ? true : budget.reserve(APIFY_RUN_BASE_RESERVED_COST);
  const createBounded =
    deps.createBoundedProvider ?? ((limit: number, tailReserve: number) => createBoundedMalaysiaRetailBenchmarkProvider(limit, { fetchCached: fetchCachedMarketObservations }, { tailReserve, meter }));

  for (const candidate of candidates) {
    // Never knowingly start a verification whose REQUIRED capacity (the pre-market reads plus the whole
    // mandatory tail: lookup, judge, deal write, outcome write) the budget cannot cover. Optional market
    // evidence is NOT required: with little or no room left it is simply skipped and the judge still runs.
    const required = APIFY_VERIFICATION_FIXED_COST;

    if (!baseReserved || (meter ? meter.remaining < required : !budget.canReserve(required))) {
      summary.deferredForBudget += 1;
      continue;
    }

    const facts = buildApifyShopeeFacts(candidate.item);

    if (!facts) {
      continue;
    }

    let marketLimit: number;

    if (meter) {
      // Metered: the REAL request count is the limiter — the meter keeps the pre-market reads and the whole
      // mandatory tail intact against every optional operation, and sees real costs (a short-circuited
      // query costs 1, not its worst case). The provider's own allowance is therefore only a FAN-OUT cap
      // (identical for every envelope size), so a bigger envelope cannot silently widen it.
      marketLimit = APIFY_MARKET_BUDGET_PER_VERIFICATION;
      meter.setMandatoryReserve(APIFY_VERIFICATION_FIXED_COST);
    } else {
      // Static: reserve the pre-market reads and the WHOLE mandatory tail first; optional evidence only
      // ever gets what remains.
      budget.reserve(APIFY_VERIFICATION_PRE_MARKET_COST);
      budget.reserve(APIFY_VERIFICATION_TAIL_RESERVED_COST);
      marketLimit = Math.min(budget.remaining, APIFY_MARKET_BUDGET_PER_VERIFICATION);
      budget.reserve(marketLimit);
    }

    const bounded = createBounded(marketLimit, APIFY_VERIFICATION_TAIL_RESERVED_COST);
    const identityKeyOf = (query: Parameters<typeof persistAcceptedObservations>[0]) => query;
    let result: AnalyzeShopeeLinkResult;
    let judgeDeferred = false;

    summary.attempted += 1;

    try {
      result = await runPipeline(facts, {
        managementSource: "automated",
        existingListingId: candidate.listingId,
        fetchMarketObservations: async (query) => {
          const observed = await bounded.provider.fetchObservations(query);

          // Build the cache for the next run: one optional write, only when the meter can spare it.
          if (!meter || meter.canSpendOptional(ACQUISITION_PERSIST_REQUESTS)) {
            try {
              await persistAcceptedObservations(identityKeyOf(query), observed.observations, {}, {});
            } catch (error) {
              console.warn("[shopee-apify] could not persist market observations:", error instanceof Error ? error.message : "unknown error");
            }
          }

          return observed;
        },
        // Own price history: a brand-new listing has exactly the snapshot just written (no request); an existing one is read once.
        loadHistoryPoints: async () => (candidate.created ? [] : (await import("@/intelligence/repository")).loadListingPricePoints(candidate.listingId)),
        // The optional-evidence cap never defers the judge (its capacity is already reserved). Only a genuine
        // overrun — the market stage somehow spent more than its allowance and so touched the tail — does.
        deferJudge: () => {
          judgeDeferred = bounded.state.overrun;

          return judgeDeferred ? APIFY_DEFERRED_REASON : null;
        },
      });
    } catch (error) {
      console.error("[shopee-apify] verification threw:", error instanceof Error ? error.message : "unknown error");
      summary.failed += 1;
      continue;
    }

    summary.verified += 1;

    if (bounded.state.evidenceCapped) {
      summary.evidenceCapped += 1;
    }

    const outcome = classifyPipelineResult(result as Pick<AnalyzeShopeeLinkResult, "status"> & { verdictReason?: string }, judgeDeferred);

    const snapshot = (result as { priceIntelligence?: import("@/intelligence/snapshot").PriceIntelligenceSnapshot }).priceIntelligence;

    summary.outcomes.push({
      listingId: candidate.listingId,
      itemId: candidate.item.itemId,
      result: outcome,
      ...(snapshot
        ? {
            intelligence: {
              referenceSource: snapshot.referenceSource,
              confidence: snapshot.confidence,
              dealConfidence: snapshot.dealConfidence,
              safeForAutomatedActivation: snapshot.safeForAutomatedActivation,
              historyQuality: snapshot.history?.quality ?? "insufficient",
              historicalPosition: snapshot.historicalPosition,
              marketRetailerCount: snapshot.marketRetailerCount,
              marketObservationCount: snapshot.marketObservationCount,
              newestObservationAgeDays: snapshot.newestObservationAgeDays,
              discountVsReferencePct: snapshot.discountVsReferencePct,
              rejectedObservations: snapshot.rejectedObservations,
            },
          }
        : {}),
    });

    if (outcome === "deferred_budget") {
      summary.deferredMidRun += 1;
    }

    if (result.status === "STRONG_DEAL") {
      summary.strongDeals += 1;
    }

    // No point burning more calls once the AI judge is down.
    if (result.status === "AI_UNAVAILABLE") {
      summary.stoppedEarly = true;
      break;
    }
  }

  summary.budgetUsed = meter ? meter.count : budget.used;
  summary.budgetLimit = meter ? meter.limit : budget.limit;

  console.log(
    `[shopee-apify] verification persisted=${summary.persisted} eligible=${summary.eligible} verified=${summary.verified} strong=${summary.strongDeals} stoppedEarly=${summary.stoppedEarly} deferredForBudget=${summary.deferredForBudget} deferredMidRun=${summary.deferredMidRun} budgetUsed=${summary.budgetUsed}/${summary.budgetLimit}${meter ? " (measured)" : ""}`
  );

  return summary;
}

/** The operator-facing report for a finished verification pass (see apify-verification-report.ts). */
export function toApifyVerificationReport(summary: ApifyVerificationSummary, now: Date = new Date()): ApifyShopeeVerificationReport {
  return buildApifyVerificationReport(
    {
      persisted: summary.persisted,
      eligible: summary.eligible,
      failedPrefilter: summary.failedPrefilter,
      skippedUnchangedPrice: summary.skippedUnchangedPrice,
      deferredBudgetUpfront: summary.deferredForBudget,
      attempted: summary.attempted,
      outcomes: summary.outcomes,
      failed: summary.failed,
      evidenceCapped: summary.evidenceCapped,
      budget: summary.attempted + summary.deferredForBudget > 0 ? { used: summary.budgetUsed, limit: summary.budgetLimit } : null,
    },
    now
  );
}
