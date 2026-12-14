/**
 * Regression for the first live Apify run: Tavily succeeded, many retailer
 * candidates were on offer, optional evidence collection used its allowance —
 * and the DeepSeek judge never ran, so no verdict was reached.
 *
 * Here the REAL runShopeeDealPipeline and the REAL bounded market provider run
 * end to end with only the external boundaries faked (Supabase repositories,
 * Tavily, retailer page fetch, product-match AI, the DeepSeek judge). Every
 * faked boundary also records its modelled request cost, so the test can prove
 * the verification stays inside the 45-request budget.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  persistNormalizedListingObservation: vi.fn(),
  loadMarketplaceIds: vi.fn(),
  findExistingDeal: vi.fn(),
  loadExistingShopeeDealSnapshot: vi.fn(),
  upsertManualShopeeDeal: vi.fn(),
  expireManualShopeeDeal: vi.fn(),
  autoQueue: vi.fn(),
  completeShopeeRefreshJob: vi.fn(),
  judgeEvaluate: vi.fn(),
  buildJudge: vi.fn(),
}));

vi.mock("@/ingestion/observe-listing", () => ({ persistNormalizedListingObservation: h.persistNormalizedListingObservation }));
vi.mock("@/ingestion/repository", () => ({ loadMarketplaceIds: h.loadMarketplaceIds }));
vi.mock("./deal-write", () => ({
  findExistingDeal: h.findExistingDeal,
  loadExistingShopeeDealSnapshot: h.loadExistingShopeeDealSnapshot,
  upsertManualShopeeDeal: h.upsertManualShopeeDeal,
  expireManualShopeeDeal: h.expireManualShopeeDeal,
}));
vi.mock("@/social/automation/queue-service", () => ({ autoQueueSocialCandidatesForActivatedDeals: h.autoQueue }));
vi.mock("./refresh-queue", () => ({ completeShopeeRefreshJob: h.completeShopeeRefreshJob }));
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));
vi.mock("./market-deal-judge", () => ({ buildShopeeMarketJudge: h.buildJudge }));

import type { ShopeeCatalogItem } from "@/ingestion/adapters/shopee-my/types";
import type { FetchBudget } from "@/ingestion/adapters/web-crawl/discovery/fetch";
import type { PersistedIngestionItem } from "@/ingestion/types";
import { createScheduledInvocationBudget, SCHEDULED_SUBREQUEST_BUDGET_LIMIT } from "@/operations/scheduler/scheduled-invocation-budget";

import { runApifyPostIngestion } from "./apify-post-ingestion";
import {
  APIFY_RUN_BASE_RESERVED_COST,
  APIFY_VERIFICATION_PRE_MARKET_COST,
  APIFY_VERIFICATION_TAIL_RESERVED_COST,
  verifyApifyShopeeCandidates,
  toApifyVerificationReport,
} from "./apify-verification";
import { createBoundedMalaysiaRetailBenchmarkProvider, MARKET_REQUEST_COSTS, type BoundedRetailBenchmark } from "./market/bounded-retail-benchmark";

const SHOPEE_MARKETPLACE_ID = "mp-shopee";
const LISTING_ID = "listing-live-1";
const DEAL_ID = "deal-live-1";

const ITEM: ShopeeCatalogItem = {
  itemId: "456",
  shopId: "123",
  title: "Razer Barracuda X Wireless Gaming Headset",
  shopName: "Shopee Shop 123",
  currentPrice: 100,
  originalPrice: 150,
  rating: 4.8,
  productUrl: "https://shopee.com.my/Razer-Barracuda-X-i.123.456",
};

const PERSISTED: PersistedIngestionItem[] = [{ raw: ITEM, listingId: LISTING_ID, created: true, priceChanged: true }];

/** Modelled requests spent OUTSIDE the optional market allowance, counted per faked boundary call. */
function modelledPipelineRequests(): number {
  const pre = h.loadMarketplaceIds.mock.calls.length * 1 + h.loadExistingShopeeDealSnapshot.mock.calls.length * 2;
  const tail = h.findExistingDeal.mock.calls.length * 1 + h.judgeEvaluate.mock.calls.length * 2 + h.upsertManualShopeeDeal.mock.calls.length * 2;

  return pre + tail;
}

/** A first-live-run-shaped market: Tavily OK, 10 retailer candidates, every page an (identity-LOW) rejection, so optional evidence keeps going until its allowance is gone. */
/** Credible INDEPENDENT market evidence already known to Cheapskit (three trusted retailers => HIGH confidence). */
const CREDIBLE_CACHED = ["A", "B", "C"].map((name, i) => ({
  merchantName: name,
  productTitle: "Razer Barracuda X Wireless Gaming Headset",
  price: 280 + i * 10,
  url: `https://retailer-${name.toLowerCase()}.example.my/p`,
  availability: "in_stock" as const,
  sourceType: "AUTHORIZED_RETAILER" as const,
  observedAt: new Date().toISOString(),
  identityConfidence: "HIGH" as const,
}));

function liveRunMarket(cachedObservations: typeof CREDIBLE_CACHED = []) {
  const inner = {
    fetchCached: vi.fn(async () => ({ observations: cachedObservations })),
    listKnownRetailerHostnames: vi.fn(async () => new Set<string>()),
    urlDiscoveryProvider: {
      providerName: "fake-tavily",
      discoverCandidateUrls: vi.fn(async () => ({
        candidates: Array.from({ length: 10 }, (_, i) => ({ title: `Razer ${i}`, url: `https://shop${i}.example.my/p`, domain: `shop${i}.example.my`, discoveredAt: "2026-01-01T00:00:00.000Z" })),
      })),
    },
    fetchCandidatePage: vi.fn(async (params: { url: string; budget: FetchBudget }) => {
      params.budget.remaining -= 1;

      return {
        ok: true as const,
        candidate: { merchant: "Shop", title: "Logitech G Pro X Headset", url: params.url, currentPrice: 300, currency: "MYR", availability: "in_stock" as const, capturedAt: "2026-01-01T00:00:00.000Z", pageConfirmation: "confirmed_product" as const },
      };
    }),
    matchCandidate: vi.fn(async () => ({ accepted: false, identityConfidence: "LOW" as const, aiOutcome: "NOT_USED" as const, reason: "x" })),
  };
  let bounded: BoundedRetailBenchmark | null = null;
  const create = (limit: number): BoundedRetailBenchmark => {
    bounded = createBoundedMalaysiaRetailBenchmarkProvider(limit, inner);

    return bounded;
  };

  return { inner, create, get bounded() { return bounded as BoundedRetailBenchmark; } };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("real network call attempted in test"); }));
  h.loadMarketplaceIds.mockResolvedValue(new Map([["shopee", SHOPEE_MARKETPLACE_ID]]));
  h.findExistingDeal.mockResolvedValue(null);
  h.loadExistingShopeeDealSnapshot.mockResolvedValue(null);
  h.upsertManualShopeeDeal.mockResolvedValue({ dealId: DEAL_ID, alreadyExisted: false });
  h.autoQueue.mockResolvedValue(undefined);
  h.judgeEvaluate.mockResolvedValue({ verdict: "WATCH", score: 40, reason: "Not strong enough." });
  h.buildJudge.mockReturnValue({ evaluate: h.judgeEvaluate });
});

describe("first-live-run shape: optional evidence is capped, the mandatory tail stays reachable", () => {
  it("NO independent evidence (only the seller's price): optional evidence was truncated, nothing is activated, the judge is not called, and it is NOT a budget deferral", async () => {
    const market = liveRunMarket();
    const budget = createScheduledInvocationBudget();

    const summary = await verifyApifyShopeeCandidates(PERSISTED, { budget, createBoundedProvider: market.create });
    const report = toApifyVerificationReport(summary);

    expect(market.inner.urlDiscoveryProvider.discoverCandidateUrls).toHaveBeenCalledTimes(1);
    expect(market.inner.fetchCandidatePage.mock.calls.length).toBeLessThan(10);
    expect(market.bounded.state.evidenceCapped).toBe(true);
    expect(report.result).toBe("insufficient_market_evidence");
    expect(report).toMatchObject({ deferred: 0, verified: 1, activated: 0 });
    expect(report.counts.optionalEvidenceCapped).toBe(1);
    expect(h.judgeEvaluate).not.toHaveBeenCalled();
    expect(h.upsertManualShopeeDeal).not.toHaveBeenCalled();
    expect(h.persistNormalizedListingObservation).not.toHaveBeenCalled();
    expect(budget.used).toBeLessThanOrEqual(SCHEDULED_SUBREQUEST_BUDGET_LIMIT);
    expect(market.bounded.state.overrun).toBe(false);
  });

  it("WITH independent evidence the DeepSeek judge IS reached and the verdict stands (weak here), inside the budget", async () => {
    const market = liveRunMarket(CREDIBLE_CACHED);
    const budget = createScheduledInvocationBudget();

    const summary = await verifyApifyShopeeCandidates(PERSISTED, { budget, createBoundedProvider: market.create });
    const report = toApifyVerificationReport(summary);

    expect(h.judgeEvaluate).toHaveBeenCalledTimes(1);
    expect(report).toMatchObject({ result: "weak_or_rejected", deferred: 0, activated: 0 });
    expect(h.upsertManualShopeeDeal).not.toHaveBeenCalled();
    expect(budget.used).toBeLessThanOrEqual(SCHEDULED_SUBREQUEST_BUDGET_LIMIT);
    expect(market.bounded.state.used).toBeLessThanOrEqual(market.bounded.state.limit);
    expect(market.bounded.state.overrun).toBe(false);
    expect(modelledPipelineRequests()).toBeLessThanOrEqual(APIFY_VERIFICATION_PRE_MARKET_COST + APIFY_VERIFICATION_TAIL_RESERVED_COST - 3);
  });

  it("independent evidence + a STRONG verdict is persisted as an active automated deal, still inside the request ceiling", async () => {
    h.judgeEvaluate.mockResolvedValue({ verdict: "STRONG_DEAL", score: 88, reason: "Well below typical retail." });
    const market = liveRunMarket(CREDIBLE_CACHED);
    const budget = createScheduledInvocationBudget();

    const summary = await verifyApifyShopeeCandidates(PERSISTED, { budget, createBoundedProvider: market.create });
    const report = toApifyVerificationReport(summary);

    expect(report).toMatchObject({ result: "activated", activated: 1, deferred: 0 });
    expect(h.upsertManualShopeeDeal).toHaveBeenCalledTimes(1);
    expect(h.upsertManualShopeeDeal).toHaveBeenCalledWith(expect.objectContaining({ listingId: LISTING_ID, managementSource: "automated" }), null);
    expect(budget.used).toBeLessThanOrEqual(45);
    expect(modelledPipelineRequests()).toBeLessThanOrEqual(APIFY_VERIFICATION_PRE_MARKET_COST + APIFY_VERIFICATION_TAIL_RESERVED_COST - 3);
  });

  it("a STRONG verdict WITHOUT independent evidence is never activated (the judge is not even consulted)", async () => {
    h.judgeEvaluate.mockResolvedValue({ verdict: "STRONG_DEAL", score: 99, reason: "Huge claimed discount." });
    const market = liveRunMarket();

    const summary = await verifyApifyShopeeCandidates(PERSISTED, { createBoundedProvider: market.create });

    expect(toApifyVerificationReport(summary)).toMatchObject({ result: "insufficient_market_evidence", activated: 0 });
    expect(h.upsertManualShopeeDeal).not.toHaveBeenCalled();
  });

  it("optional retailer fetches stop BEFORE consuming the reserved tail: the tail's 8 + pre-market 3 + base 24 are never touched by evidence", async () => {
    const market = liveRunMarket();
    const budget = createScheduledInvocationBudget();

    await verifyApifyShopeeCandidates(PERSISTED, { budget, createBoundedProvider: market.create });

    const reservedElsewhere = APIFY_RUN_BASE_RESERVED_COST + APIFY_VERIFICATION_PRE_MARKET_COST + APIFY_VERIFICATION_TAIL_RESERVED_COST;

    expect(market.bounded.state.limit).toBe(45 - reservedElsewhere);
    const maxPages = market.bounded.state.limit - MARKET_REQUEST_COSTS.existingDataRead - MARKET_REQUEST_COSTS.knownRetailerHostnames - MARKET_REQUEST_COSTS.tavilySearch;

    expect(market.inner.fetchCandidatePage.mock.calls.length).toBeLessThanOrEqual(maxPages);
  });
});

describe("true low-budget case still degrades safely", () => {
  it("not enough REQUIRED capacity: no market work, no judge, no deal change, deferred_budget — listing/history untouched", async () => {
    const market = liveRunMarket();
    const tooSmall = createScheduledInvocationBudget(APIFY_RUN_BASE_RESERVED_COST + APIFY_VERIFICATION_PRE_MARKET_COST + APIFY_VERIFICATION_TAIL_RESERVED_COST - 1); // one short of the REQUIRED capacity

    const summary = await verifyApifyShopeeCandidates(PERSISTED, { budget: tooSmall, createBoundedProvider: market.create });
    const report = toApifyVerificationReport(summary);

    expect(report).toMatchObject({ result: "deferred_budget", deferred: 1, attempted: 0 });
    expect(market.inner.urlDiscoveryProvider.discoverCandidateUrls).not.toHaveBeenCalled();
    expect(market.inner.fetchCandidatePage).not.toHaveBeenCalled();
    expect(h.judgeEvaluate).not.toHaveBeenCalled();
    expect(h.upsertManualShopeeDeal).not.toHaveBeenCalled();
    expect(h.expireManualShopeeDeal).not.toHaveBeenCalled();
    expect(h.persistNormalizedListingObservation).not.toHaveBeenCalled();
    expect(tooSmall.used).toBeLessThanOrEqual(tooSmall.limit);
  });
});

describe("observability does not break a successful verification", () => {
  it("a failing outcome write after a STRONG verdict leaves the activated result and the deal intact", async () => {
    h.judgeEvaluate.mockResolvedValue({ verdict: "STRONG_DEAL", score: 90, reason: "Great." });
    const market = liveRunMarket(CREDIBLE_CACHED);

    const report = await runApifyPostIngestion(PERSISTED, { runId: "run-1", sourceId: "source-1" }, {
      recordOutcome: vi.fn().mockRejectedValue(new Error("metadata write failed")),
      verify: { createBoundedProvider: market.create },
    });

    expect(report).toMatchObject({ result: "activated", activated: 1 });
    expect(h.upsertManualShopeeDeal).toHaveBeenCalledTimes(1);
  });
});
