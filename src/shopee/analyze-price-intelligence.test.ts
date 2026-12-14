/**
 * Price & Market Intelligence inside the automated Shopee pipeline: what may (and may not) activate a deal, that the
 * deterministic gate cannot be overridden by the AI judge, and that an evidence/intelligence outage is never a
 * negative verdict. All Tavily, DeepSeek and Supabase boundaries are mocked/injected — no network.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const { persistNormalizedListingObservation, loadMarketplaceIds, findExistingDeal, loadExistingShopeeDealSnapshot, upsertManualShopeeDeal, expireManualShopeeDeal, autoQueueSocialCandidatesForActivatedDeals, completeShopeeRefreshJob } = vi.hoisted(() => ({
  completeShopeeRefreshJob: vi.fn(),
  persistNormalizedListingObservation: vi.fn(),
  loadMarketplaceIds: vi.fn(),
  findExistingDeal: vi.fn(),
  loadExistingShopeeDealSnapshot: vi.fn(),
  upsertManualShopeeDeal: vi.fn(),
  expireManualShopeeDeal: vi.fn(),
  autoQueueSocialCandidatesForActivatedDeals: vi.fn(),
}));

vi.mock("@/ingestion/observe-listing", () => ({ persistNormalizedListingObservation }));
vi.mock("@/ingestion/repository", () => ({ loadMarketplaceIds }));
vi.mock("./deal-write", () => ({ findExistingDeal, loadExistingShopeeDealSnapshot, upsertManualShopeeDeal, expireManualShopeeDeal }));
vi.mock("@/social/automation/queue-service", () => ({ autoQueueSocialCandidatesForActivatedDeals }));
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));
vi.mock("./refresh-queue", () => ({ completeShopeeRefreshJob }));

import type { PricePoint } from "@/intelligence/types";

import { runShopeeDealPipeline } from "./analyze";
import type { ShopeeManualFactsWithPrice } from "./types";

const TITLE = "Haier HW-100 Washer";
const FACTS: ShopeeManualFactsWithPrice = {
  marketplace: "shopee",
  itemId: "456",
  shopId: "123",
  title: TITLE,
  canonicalUrl: "https://shopee.com.my/Haier-HW-100-Washer-i.123.456",
  affiliateUrl: "",
  imageUrl: null,
  currentPrice: 199,
  priceQualifier: "NORMAL",
  referencePrice: 399, // the seller's own strike-through: never evidence
  currency: "MYR",
  availability: null,
  shopName: "Shopee Shop 123",
};

const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();
const retail = (host: string, price: number, overrides: Record<string, unknown> = {}) => ({
  merchantName: host,
  productTitle: TITLE,
  url: `https://${host}.retailer.my/p`,
  price,
  availability: "in_stock" as const,
  sourceType: "ESTABLISHED_RETAILER" as const,
  observedAt: day(1),
  identityConfidence: "HIGH" as const,
  ...overrides,
});
const market = (...observations: ReturnType<typeof retail>[]) => vi.fn(async () => ({ observations }));
const strongJudge = () => ({ evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 88, reason: "Great." }) });

/** ~95 daily observations around 265 ending at today's price: meaningful history. */
const history = (current: number): PricePoint[] => Array.from({ length: 95 }, (_, i) => 94 - i).map((d) => ({ price: d === 0 ? current : 265 + (d % 3) - 1, observedAt: day(d) }));

const options = (extra: Record<string, unknown> = {}) => ({ managementSource: "automated" as const, judge: strongJudge(), ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  loadMarketplaceIds.mockResolvedValue(new Map([["shopee", "mp-shopee"]]));
  findExistingDeal.mockResolvedValue(null);
  loadExistingShopeeDealSnapshot.mockResolvedValue(null);
  persistNormalizedListingObservation.mockResolvedValue({ ok: true, listingId: "listing-1", created: true, priceChanged: true });
  upsertManualShopeeDeal.mockResolvedValue({ dealId: "deal-1", alreadyExisted: false });
  autoQueueSocialCandidatesForActivatedDeals.mockResolvedValue(undefined);
});

describe("a genuine verified deal", () => {
  it("market evidence (3 retailers) + meaningful history: activates, judged with the deterministic summary, and the intelligence snapshot is stored with the deal", async () => {
    const judge = strongJudge();
    const result = await runShopeeDealPipeline(FACTS, options({ judge, fetchMarketObservations: market(retail("a", 279), retail("b", 285), retail("c", 291)), loadHistoryPoints: async () => history(199) }));

    expect(result.status).toBe("STRONG_DEAL");
    expect(judge.evaluate).toHaveBeenCalledTimes(1);

    const written = upsertManualShopeeDeal.mock.calls[0][0];

    expect(written.marketEvidenceType).toBe("MALAYSIA_RETAIL_BENCHMARK");
    expect(written.referencePrice).toBeGreaterThan(264);
    expect(written.referencePrice).not.toBe(399); // never the seller's number
    expect(written.priceIntelligence).toMatchObject({ safeForAutomatedActivation: true, dealConfidence: "VERY_HIGH", referenceSource: "market_and_history", marketRetailerCount: 3 });
    expect(written.priceIntelligence.explanation.bullets.length).toBeGreaterThan(0);
  });

  it("market evidence alone (no history loader) is unchanged: activates against the market median", async () => {
    const result = await runShopeeDealPipeline(FACTS, options({ fetchMarketObservations: market(retail("a", 279), retail("b", 285), retail("c", 291)) }));

    expect(result.status).toBe("STRONG_DEAL");
    expect(upsertManualShopeeDeal.mock.calls[0][0].referencePrice).toBe(285);
  });
});

describe("seller original price can never activate an automated deal", () => {
  it("no market evidence, no history: MARKET_BENCHMARK_UNAVAILABLE, judge never called, nothing written — despite a 50% 'discount'", async () => {
    const judge = strongJudge();
    const result = await runShopeeDealPipeline(FACTS, options({ judge, fetchMarketObservations: market(), loadHistoryPoints: async () => [] }));

    expect(result.status).toBe("MARKET_BENCHMARK_UNAVAILABLE");
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(upsertManualShopeeDeal).not.toHaveBeenCalled();
    expect(result).toMatchObject({ priceIntelligence: { safeForAutomatedActivation: false, referenceSource: "seller_original_price" } });
  });

  it("one unknown retailer / marketplace seller pages are not a trusted market", async () => {
    const result = await runShopeeDealPipeline(
      FACTS,
      options({ fetchMarketObservations: market(retail("lone", 285), retail("m1", 280, { sourceType: "MARKETPLACE" }), retail("u1", 281, { sourceType: "VERIFIED_UNKNOWN_RETAILER" }), retail("u2", 282, { sourceType: "VERIFIED_UNKNOWN_RETAILER" })) })
    );

    expect(result.status).toBe("MARKET_BENCHMARK_UNAVAILABLE");
  });
});

describe("history as independent evidence (policy)", () => {
  it("meaningful history at a new historical low with a big discount MAY satisfy the requirement — evidence type says so, never the seller price", async () => {
    const result = await runShopeeDealPipeline({ ...FACTS, currentPrice: 199 }, options({ fetchMarketObservations: market(), loadHistoryPoints: async () => history(199) }));

    expect(result.status).toBe("STRONG_DEAL");
    expect(upsertManualShopeeDeal.mock.calls[0][0]).toMatchObject({ marketEvidenceType: "CHEAPSKIT_PRICE_HISTORY" });
    expect(upsertManualShopeeDeal.mock.calls[0][0].referencePrice).toBeLessThan(270);
  });

  it("…but not when the discount is modest (history-only is deliberately stricter)", async () => {
    const result = await runShopeeDealPipeline({ ...FACTS, currentPrice: 245 }, options({ fetchMarketObservations: market(), loadHistoryPoints: async () => history(245) }));

    expect(result.status).toBe("MARKET_BENCHMARK_UNAVAILABLE");
  });

  it("…and a brand-new listing's single snapshot is never a trend", async () => {
    const result = await runShopeeDealPipeline(FACTS, options({ fetchMarketObservations: market(), loadHistoryPoints: async () => [{ price: 199, observedAt: day(0) }] }));

    expect(result.status).toBe("MARKET_BENCHMARK_UNAVAILABLE");
  });
});

describe("the AI judge cannot override the deterministic gate", () => {
  it("unsafe evidence never reaches the judge, however strongly it would have voted", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 100, reason: "69% off!" }) };
    const result = await runShopeeDealPipeline(FACTS, options({ judge, fetchMarketObservations: market(retail("lone", 285)) }));

    expect(result.status).toBe("MARKET_BENCHMARK_UNAVAILABLE");
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(upsertManualShopeeDeal).not.toHaveBeenCalled();
  });

  it("a stale-only market (observations past their freshness window) is unsafe even with HIGH identity", async () => {
    const result = await runShopeeDealPipeline(FACTS, options({ fetchMarketObservations: market(retail("a", 279, { observedAt: day(40) }), retail("b", 285, { observedAt: day(40) }), retail("c", 291, { observedAt: day(40) })) }));

    expect(result.status).toBe("MARKET_BENCHMARK_UNAVAILABLE");
  });

  it("evidence for a DIFFERENT variant (10000mAh vs 20000mAh) is rejected, not compared", async () => {
    const power = { ...FACTS, title: "Anker PowerCore 10000mAh Power Bank" };
    const wrong = (host: string, price: number) => retail(host, price, { productTitle: "Anker PowerCore 20000mAh Power Bank" });
    const result = await runShopeeDealPipeline(power, options({ fetchMarketObservations: market(wrong("a", 279), wrong("b", 285), wrong("c", 291)) }));

    expect(result.status).toBe("MARKET_BENCHMARK_UNAVAILABLE");
  });
});

describe("an intelligence/evidence outage is not a negative verdict", () => {
  const activeDeal = { dealId: "deal-9", listingId: "listing-1", dealStatus: "active", managementSource: "automated", currentPrice: 199, referencePrice: 285, discountPercent: 30, savingsAmount: 86, reason: {} };

  it("a history outage (null) never blocks market-qualified evidence", async () => {
    const result = await runShopeeDealPipeline(FACTS, options({ fetchMarketObservations: market(retail("a", 279), retail("b", 285), retail("c", 291)), loadHistoryPoints: async () => null }));

    expect(result.status).toBe("STRONG_DEAL");
  });

  it("a throwing history loader is contained", async () => {
    const result = await runShopeeDealPipeline(
      FACTS,
      options({
        fetchMarketObservations: market(retail("a", 279), retail("b", 285), retail("c", 291)),
        loadHistoryPoints: async () => {
          throw new Error("db down");
        },
      })
    );

    expect(result.status).toBe("STRONG_DEAL");
  });

  it("no evidence available this run (outage): an EXISTING active automated deal is NOT expired", async () => {
    loadExistingShopeeDealSnapshot.mockResolvedValue(activeDeal);

    const result = await runShopeeDealPipeline(FACTS, options({ fetchMarketObservations: market(), loadHistoryPoints: async () => null }));

    expect(result.status).toBe("MARKET_BENCHMARK_UNAVAILABLE");
    expect(expireManualShopeeDeal).not.toHaveBeenCalled();
  });

  it("a pure data gap (no reference of ANY kind) does not expire an automated deal either — manual behaviour is unchanged", async () => {
    loadExistingShopeeDealSnapshot.mockResolvedValue(activeDeal);

    await runShopeeDealPipeline({ ...FACTS, referencePrice: null }, options({ fetchMarketObservations: market() }));

    expect(expireManualShopeeDeal).not.toHaveBeenCalled();
  });

  it("the manual flow never computes or requires intelligence", async () => {
    const loadHistoryPoints = vi.fn(async () => []);
    const result = await runShopeeDealPipeline({ ...FACTS, currentPrice: 100 }, { judge: strongJudge(), fetchMarketObservations: market(), loadHistoryPoints });

    expect(loadHistoryPoints).not.toHaveBeenCalled();
    expect(result.status).toBe("STRONG_DEAL"); // manual: seller reference remains a human-reviewed path
  });
});

describe("cached evidence is reused without re-fetching", () => {
  it("observations supplied by the cache seam alone satisfy the requirement: no live provider call is needed by the pipeline", async () => {
    const cached = market(retail("a", 279), retail("b", 285));
    const result = await runShopeeDealPipeline(FACTS, options({ fetchMarketObservations: cached }));

    expect(result.status).toBe("STRONG_DEAL");
    expect(cached).toHaveBeenCalledTimes(1);
  });
});
