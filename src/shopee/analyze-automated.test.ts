/**
 * runShopeeDealPipeline with managementSource "automated" (the Apify path) vs
 * the default "manual" (admin / Chrome-extension path). All Tavily, DeepSeek
 * and Supabase boundaries are mocked or injected — no real network.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  persistNormalizedListingObservation,
  loadMarketplaceIds,
  findExistingDeal,
  loadExistingShopeeDealSnapshot,
  upsertManualShopeeDeal,
  expireManualShopeeDeal,
  autoQueueSocialCandidatesForActivatedDeals,
  completeShopeeRefreshJob,
} = vi.hoisted(() => ({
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

import { runShopeeDealPipeline } from "./analyze";
import type { ShopeeManualFactsWithPrice } from "./types";

const MARKETPLACE_ID = "mp-shopee";
const LISTING_ID = "listing-1";
const DEAL_ID = "deal-1";

const FACTS: ShopeeManualFactsWithPrice = {
  marketplace: "shopee",
  itemId: "456",
  shopId: "123",
  title: "Haier 20KG Washer",
  canonicalUrl: "https://shopee.com.my/Haier-20KG-Washer-i.123.456",
  affiliateUrl: "",
  imageUrl: null,
  currentPrice: 100,
  priceQualifier: "NORMAL",
  referencePrice: 150,
  currency: "MYR",
  availability: null,
  shopName: "Shopee Shop 123",
};

function retail(price: number, name: string, title: string = FACTS.title) {
  return {
    merchantName: name,
    productTitle: title,
    url: `https://${name.toLowerCase()}.retailer.my/product`,
    price,
    availability: "in_stock" as const,
    sourceType: "ESTABLISHED_RETAILER" as const,
    observedAt: new Date().toISOString(),
    identityConfidence: "HIGH" as const,
  };
}

const strongJudge = () => ({ evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 85, reason: "Great." }) });
const noMarket = () => vi.fn(async () => ({ observations: [] }));
/** Credible, INDEPENDENT external Malaysian retail pricing: three retailers => HIGH confidence. */
const credibleMarket = (title: string = FACTS.title) => vi.fn(async () => ({ observations: [retail(289, "A", title), retail(299, "B", title), retail(309, "C", title)] }));

beforeEach(() => {
  vi.clearAllMocks();
  loadMarketplaceIds.mockResolvedValue(new Map([["shopee", MARKETPLACE_ID]]));
  findExistingDeal.mockResolvedValue(null);
  loadExistingShopeeDealSnapshot.mockResolvedValue(null);
  persistNormalizedListingObservation.mockResolvedValue({ ok: true, listingId: LISTING_ID, created: true, priceChanged: true });
  upsertManualShopeeDeal.mockResolvedValue({ dealId: DEAL_ID, alreadyExisted: false });
  autoQueueSocialCandidatesForActivatedDeals.mockResolvedValue(undefined);
});

describe("runShopeeDealPipeline — automated (Apify) ownership", () => {
  it("a strong verified deal is written as an ACTIVE-path upsert owned by 'automated', never 'manual'", async () => {
    const judge = strongJudge();

    const result = await runShopeeDealPipeline(FACTS, { managementSource: "automated", judge, fetchMarketObservations: credibleMarket() });

    expect(result).toMatchObject({ status: "STRONG_DEAL", dealId: DEAL_ID });
    expect(judge.evaluate).toHaveBeenCalledTimes(1);
    expect(upsertManualShopeeDeal).toHaveBeenCalledWith(expect.objectContaining({ listingId: LISTING_ID, managementSource: "automated" }), null);
    expect(upsertManualShopeeDeal).not.toHaveBeenCalledWith(expect.objectContaining({ managementSource: "manual" }), expect.anything());
  });

  it("uses the shared market qualification: a Malaysian retail benchmark drives the reference price, not the seller's original price", async () => {
    const judge = strongJudge();
    const fetchMarketObservations = vi.fn(async () => ({ observations: [retail(289, "A", "Haier HW-100 Washer"), retail(299, "B", "Haier HW-100 Washer"), retail(309, "C", "Haier HW-100 Washer")] }));

    await runShopeeDealPipeline({ ...FACTS, title: "Haier HW-100 Washer" }, { managementSource: "automated", judge, fetchMarketObservations });

    expect(fetchMarketObservations).toHaveBeenCalledTimes(1);
    expect(upsertManualShopeeDeal).toHaveBeenCalledWith(
      expect.objectContaining({ referencePrice: 299, marketEvidenceType: "MALAYSIA_RETAIL_BENCHMARK", managementSource: "automated" }),
      null
    );
  });

  it.each([
    ["WATCH", { verdict: "WATCH", score: 40, reason: "meh" }],
    ["IGNORE", { verdict: "IGNORE", score: 10, reason: "trivial" }],
    ["a STRONG_DEAL below the activation score", { verdict: "STRONG_DEAL", score: 50, reason: "borderline" }],
  ])("weak verification (%s) keeps the listing but creates no deal", async (_label, verdict) => {
    const judge = { evaluate: vi.fn().mockResolvedValue(verdict) };

    const result = await runShopeeDealPipeline(FACTS, { managementSource: "automated", judge, fetchMarketObservations: credibleMarket() });

    expect(["WATCH", "IGNORE"]).toContain(result.status);
    expect(persistNormalizedListingObservation).toHaveBeenCalledTimes(1);
    expect(upsertManualShopeeDeal).not.toHaveBeenCalled();
    expect(autoQueueSocialCandidatesForActivatedDeals).not.toHaveBeenCalled();
  });

  it("an unavailable AI judge creates no deal", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "WATCH", score: 0, reason: "AI Deal Judge unavailable — retained for later re-judging." }) };

    expect((await runShopeeDealPipeline(FACTS, { managementSource: "automated", judge, fetchMarketObservations: credibleMarket() })).status).toBe("AI_UNAVAILABLE");
    expect(upsertManualShopeeDeal).not.toHaveBeenCalled();
  });

  it("the seller's original price alone is not proof: no market evidence + no seller price => no judge call, no deal", async () => {
    const judge = strongJudge();

    const result = await runShopeeDealPipeline({ ...FACTS, referencePrice: null }, { managementSource: "automated", judge, fetchMarketObservations: noMarket() });

    expect(result.status).toBe("MARKET_BENCHMARK_UNAVAILABLE");
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(upsertManualShopeeDeal).not.toHaveBeenCalled();
  });

  it("an automated run never touches a manually-managed deal: no market fetch, no judge, no write, no expiry", async () => {
    loadExistingShopeeDealSnapshot.mockResolvedValue({
      listingId: LISTING_ID,
      dealId: DEAL_ID,
      dealStatus: "active",
      managementSource: "manual",
      currentPrice: 120,
      referencePrice: 200,
      discountPercent: 40,
      savingsAmount: 80,
      reason: {},
    });
    const judge = strongJudge();
    const fetchMarketObservations = noMarket();

    const result = await runShopeeDealPipeline(FACTS, { managementSource: "automated", judge, fetchMarketObservations });

    expect(result).toMatchObject({ status: "ALREADY_EXISTS", dealId: DEAL_ID });
    expect(fetchMarketObservations).not.toHaveBeenCalled();
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(upsertManualShopeeDeal).not.toHaveBeenCalled();
    expect(expireManualShopeeDeal).not.toHaveBeenCalled();
  });

  it("the second guard also protects a manual row the snapshot did not see, before the judge runs", async () => {
    findExistingDeal.mockResolvedValue({ id: DEAL_ID, status: "candidate", startsAt: "2026-01-01T00:00:00.000Z", managementSource: "manual" });
    const judge = strongJudge();

    const result = await runShopeeDealPipeline(FACTS, { managementSource: "automated", judge, fetchMarketObservations: credibleMarket() });

    expect(result.status).toBe("ALREADY_EXISTS");
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(upsertManualShopeeDeal).not.toHaveBeenCalled();
  });

  it("expires only a stale ACTIVE AUTOMATED deal when re-verification no longer qualifies", async () => {
    findExistingDeal.mockResolvedValue({ id: DEAL_ID, status: "active", startsAt: "2026-01-01T00:00:00.000Z", managementSource: "automated" });
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "IGNORE", score: 10, reason: "no" }) };

    await runShopeeDealPipeline(FACTS, { managementSource: "automated", judge, fetchMarketObservations: credibleMarket() });

    expect(expireManualShopeeDeal).toHaveBeenCalledWith(DEAL_ID);
  });
});

describe("runShopeeDealPipeline — existing manual / extension behaviour is unchanged", () => {
  it("defaults to 'manual' ownership", async () => {
    await runShopeeDealPipeline(FACTS, { judge: strongJudge(), fetchMarketObservations: noMarket() });

    expect(upsertManualShopeeDeal).toHaveBeenCalledWith(expect.objectContaining({ managementSource: "manual" }), null);
  });

  it("a manual run still does not expire an existing automated deal", async () => {
    findExistingDeal.mockResolvedValue({ id: DEAL_ID, status: "active", startsAt: "2026-01-01T00:00:00.000Z", managementSource: "automated" });
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "IGNORE", score: 10, reason: "no" }) };

    await runShopeeDealPipeline(FACTS, { judge, fetchMarketObservations: noMarket() });

    expect(expireManualShopeeDeal).not.toHaveBeenCalled();
  });

  it("a manual run still takes over / refreshes via the same upsert and may reuse a manual snapshot", async () => {
    findExistingDeal.mockResolvedValue({ id: DEAL_ID, status: "active", startsAt: "2026-01-01T00:00:00.000Z", managementSource: "manual" });

    const result = await runShopeeDealPipeline(FACTS, { judge: strongJudge(), fetchMarketObservations: noMarket() });

    expect(result.status).toBe("STRONG_DEAL");
    expect(upsertManualShopeeDeal).toHaveBeenCalledWith(expect.objectContaining({ managementSource: "manual" }), expect.objectContaining({ id: DEAL_ID }));
  });
});

describe("runShopeeDealPipeline — request-budgeted automated options", () => {
  it("existingListingId: the already-persisted listing is NOT re-persisted and the refresh job is not touched, but the deal is written against that id", async () => {
    const judge = strongJudge();

    const result = await runShopeeDealPipeline(FACTS, {
      managementSource: "automated",
      existingListingId: "pre-persisted-listing",
      judge,
      fetchMarketObservations: credibleMarket(),
    });

    expect(result).toMatchObject({ status: "STRONG_DEAL", listingId: "pre-persisted-listing" });
    expect(persistNormalizedListingObservation).not.toHaveBeenCalled();
    expect(completeShopeeRefreshJob).not.toHaveBeenCalled();
    expect(upsertManualShopeeDeal).toHaveBeenCalledWith(expect.objectContaining({ listingId: "pre-persisted-listing", managementSource: "automated" }), null);
  });

  it("without existingListingId (manual / extension flow) the listing is persisted and the refresh job completed exactly as before", async () => {
    await runShopeeDealPipeline(FACTS, { judge: strongJudge(), fetchMarketObservations: credibleMarket() });

    expect(persistNormalizedListingObservation).toHaveBeenCalledTimes(1);
    expect(completeShopeeRefreshJob).toHaveBeenCalledWith(LISTING_ID);
  });

  it("deferJudge returning a reason: the AI judge is NOT called, nothing is activated, the result is AI_UNAVAILABLE, and an existing automated deal is not expired", async () => {
    findExistingDeal.mockResolvedValue({ id: DEAL_ID, status: "active", startsAt: "2026-01-01T00:00:00.000Z", managementSource: "automated" });
    const judge = strongJudge();

    const result = await runShopeeDealPipeline(FACTS, {
      managementSource: "automated",
      judge,
      fetchMarketObservations: credibleMarket(),
      deferJudge: () => "verification deferred — request budget exhausted before the market comparison finished.",
    });

    expect(result.status).toBe("AI_UNAVAILABLE");
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(upsertManualShopeeDeal).not.toHaveBeenCalled();
    expect(expireManualShopeeDeal).not.toHaveBeenCalled();
    expect(autoQueueSocialCandidatesForActivatedDeals).not.toHaveBeenCalled();
  });

  it("deferJudge returning null changes nothing: the judge runs and a strong deal is written", async () => {
    const judge = strongJudge();

    const result = await runShopeeDealPipeline(FACTS, { managementSource: "automated", judge, fetchMarketObservations: credibleMarket(), deferJudge: () => null });

    expect(result.status).toBe("STRONG_DEAL");
    expect(judge.evaluate).toHaveBeenCalledTimes(1);
  });
});

describe("CHEAPSKIT RULE: the seller's original price is never, by itself, enough to activate an AUTOMATED deal", () => {
  // RM50 against a seller strike-through of RM159 — a 69% "discount" that is entirely the seller's own claim.
  const SELLER_ONLY: ShopeeManualFactsWithPrice = { ...FACTS, currentPrice: 50, referencePrice: 159 };

  it("seller original price only (no market evidence, no Cheapskit history): NOT active, the judge is not even called", async () => {
    const judge = strongJudge();

    const result = await runShopeeDealPipeline(SELLER_ONLY, { managementSource: "automated", judge, fetchMarketObservations: noMarket() });

    expect(result.status).toBe("MARKET_BENCHMARK_UNAVAILABLE");
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(upsertManualShopeeDeal).not.toHaveBeenCalled();
    expect(autoQueueSocialCandidatesForActivatedDeals).not.toHaveBeenCalled();
  });

  it("even if the AI judge would say STRONG_DEAL 100, seller-only evidence cannot activate (the guard is deterministic, not up to the model)", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 100, reason: "Huge discount!" }) };

    await runShopeeDealPipeline(SELLER_ONLY, { managementSource: "automated", judge, fetchMarketObservations: noMarket() });

    expect(upsertManualShopeeDeal).not.toHaveBeenCalled();
  });

  it("seller original price + WEAK external evidence (a single retailer => LOW confidence): still NOT active", async () => {
    const judge = strongJudge();
    const weak = vi.fn(async () => ({ observations: [retail(289, "OnlyOne")] }));

    const result = await runShopeeDealPipeline(SELLER_ONLY, { managementSource: "automated", judge, fetchMarketObservations: weak });

    expect(result.status).toBe("MARKET_BENCHMARK_UNAVAILABLE");
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(upsertManualShopeeDeal).not.toHaveBeenCalled();
  });

  it("seller original price + two LOW-identity observations (rejected as not the same product) is the same as no evidence", async () => {
    const judge = strongJudge();
    const lowIdentity = vi.fn(async () => ({ observations: [{ ...retail(289, "A"), identityConfidence: "LOW" as const }, { ...retail(299, "B"), identityConfidence: "LOW" as const }] }));

    await runShopeeDealPipeline(SELLER_ONLY, { managementSource: "automated", judge, fetchMarketObservations: lowIdentity });

    expect(upsertManualShopeeDeal).not.toHaveBeenCalled();
  });

  it("an existing ACTIVE automated deal is left untouched (not expired) when a later, thinner run has no independent evidence", async () => {
    findExistingDeal.mockResolvedValue({ id: DEAL_ID, status: "active", startsAt: "2026-01-01T00:00:00.000Z", managementSource: "automated" });

    await runShopeeDealPipeline(SELLER_ONLY, { managementSource: "automated", judge: strongJudge(), fetchMarketObservations: noMarket() });

    expect(upsertManualShopeeDeal).not.toHaveBeenCalled();
    expect(expireManualShopeeDeal).not.toHaveBeenCalled();
  });

  it("credible INDEPENDENT evidence (3 retailers, HIGH) + a strong discount + a strong judge verdict MAY activate, and is judged against the MARKET, not the seller's price", async () => {
    const judge = strongJudge();

    const result = await runShopeeDealPipeline({ ...SELLER_ONLY, title: "Haier HW-100 Washer" }, { managementSource: "automated", judge, fetchMarketObservations: credibleMarket("Haier HW-100 Washer") });

    expect(result.status).toBe("STRONG_DEAL");
    expect(upsertManualShopeeDeal).toHaveBeenCalledWith(
      expect.objectContaining({ managementSource: "automated", evidenceType: "RETAILER_REFERENCE", marketEvidenceType: "MALAYSIA_RETAIL_BENCHMARK", referencePrice: 299 }),
      null
    );
  });

  it("MEDIUM confidence (two trusted retailers) is enough independent evidence", async () => {
    const two = vi.fn(async () => ({ observations: [retail(289, "A"), retail(299, "B")] }));

    const result = await runShopeeDealPipeline(SELLER_ONLY, { managementSource: "automated", judge: strongJudge(), fetchMarketObservations: two });

    expect(result.status).toBe("STRONG_DEAL");
  });

  it("the MANUAL / extension flow is unchanged: a human-reviewed seller-reference deal can still be activated", async () => {
    const result = await runShopeeDealPipeline(SELLER_ONLY, { judge: strongJudge(), fetchMarketObservations: noMarket() });

    expect(result.status).toBe("STRONG_DEAL");
    expect(upsertManualShopeeDeal).toHaveBeenCalledWith(expect.objectContaining({ managementSource: "manual" }), null);
  });
});
