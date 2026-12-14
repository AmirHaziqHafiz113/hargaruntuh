import { beforeEach, describe, expect, it, vi } from "vitest";

const { repositoryMocks, autoQueueMock, assessDealMock, findPreviousDistinctPriceMock } = vi.hoisted(() => ({
  repositoryMocks: {
    loadActiveListings: vi.fn(),
    loadRecentPriceHistory: vi.fn(),
    loadWebCrawlMarketplaceIds: vi.fn(),
    findExistingDeal: vi.fn(),
    upsertQualifyingDeal: vi.fn(),
    expireDeal: vi.fn(),
  },
  autoQueueMock: vi.fn(),
  assessDealMock: vi.fn(),
  findPreviousDistinctPriceMock: vi.fn(),
}));

vi.mock("./repository", () => repositoryMocks);
vi.mock("@/social/automation/queue-service", () => ({ autoQueueSocialCandidatesForActivatedDeals: autoQueueMock }));
vi.mock("./score", () => ({ assessDeal: assessDealMock, findPreviousDistinctPrice: findPreviousDistinctPriceMock }));

import { evaluateDeals } from "./evaluate";

const TRUSTED_MARKETPLACE_ID = "marketplace-trusted";
const WEB_CRAWL_MARKETPLACE_ID = "marketplace-web-crawl";

const LISTING = { listingId: "listing-1", marketplaceId: TRUSTED_MARKETPLACE_ID, currentPrice: 649, rating: 4.5, reviewCount: 100 };

const QUALIFYING_ACTIVE_ASSESSMENT = {
  qualifies: true,
  status: "active" as const,
  score: 85,
  discountPercent: 30,
  savingsAmount: 100,
  components: { priceDrop: 60, savings: 20, rating: 10, reviews: 10 },
  reason: {
    algorithmVersion: "v1",
    previousPrice: 749,
    currentPrice: 649,
    savingsAmount: 100,
    discountPercent: 30,
    components: { priceDrop: 60, savings: 20, rating: 10, reviews: 10 },
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  repositoryMocks.findExistingDeal.mockResolvedValue(null);
  repositoryMocks.loadRecentPriceHistory.mockResolvedValue([]);
  repositoryMocks.loadWebCrawlMarketplaceIds.mockResolvedValue(new Set([WEB_CRAWL_MARKETPLACE_ID]));
  findPreviousDistinctPriceMock.mockReturnValue(749);
  autoQueueMock.mockResolvedValue(undefined);
});

describe("evaluateDeals — automatic social queueing integration", () => {
  it("calls autoQueueSocialCandidatesForActivatedDeals once, after the loop, with the newly activated deal's facts", async () => {
    repositoryMocks.loadActiveListings.mockResolvedValue([LISTING]);
    repositoryMocks.upsertQualifyingDeal.mockResolvedValue("deal-1");
    assessDealMock.mockReturnValue(QUALIFYING_ACTIVE_ASSESSMENT);

    const result = await evaluateDeals();

    expect(result.activated).toBe(1);
    expect(autoQueueMock).toHaveBeenCalledTimes(1);
    expect(autoQueueMock).toHaveBeenCalledWith([
      {
        dealId: "deal-1",
        score: 85,
        discountPercent: 30,
        savingsAmount: 100,
        currentPrice: 649,
        referencePrice: 749,
      },
    ]);
  });

  it("does not call autoQueueSocialCandidatesForActivatedDeals at all when nothing activates this pass", async () => {
    repositoryMocks.loadActiveListings.mockResolvedValue([LISTING]);
    assessDealMock.mockReturnValue({ ...QUALIFYING_ACTIVE_ASSESSMENT, qualifies: false, status: null });

    await evaluateDeals();

    expect(autoQueueMock).not.toHaveBeenCalled();
  });

  it("collects a 'candidate'-status deal's score too, but does NOT include it in the auto-queue batch", async () => {
    repositoryMocks.loadActiveListings.mockResolvedValue([LISTING]);
    repositoryMocks.upsertQualifyingDeal.mockResolvedValue("deal-2");
    assessDealMock.mockReturnValue({ ...QUALIFYING_ACTIVE_ASSESSMENT, status: "candidate" });

    const result = await evaluateDeals();

    expect(result.candidates).toBe(1);
    expect(result.activated).toBe(0);
    expect(autoQueueMock).not.toHaveBeenCalled();
  });
});

describe("evaluateDeals — skipped listings cost no database work (sweep request waste removed)", () => {
  const SHOPEE = { ...LISTING, listingId: "shopee-1", marketplaceId: "marketplace-shopee", marketplaceSlug: "shopee" };
  const WEB = { ...LISTING, listingId: "web-1", marketplaceId: WEB_CRAWL_MARKETPLACE_ID };

  it("a skipped shopee listing causes no deal lookup and no price-history lookup", async () => {
    repositoryMocks.loadActiveListings.mockResolvedValue([SHOPEE]);

    await evaluateDeals();

    expect(repositoryMocks.findExistingDeal).not.toHaveBeenCalled();
    expect(repositoryMocks.loadRecentPriceHistory).not.toHaveBeenCalled();
  });

  it("300 skipped shopee/web-crawl listings produce ZERO per-listing requests; only the two batch loads happen", async () => {
    const skipped = Array.from({ length: 300 }, (_, i) => (i % 2 === 0 ? { ...SHOPEE, listingId: `s-${i}` } : { ...WEB, listingId: `w-${i}` }));

    repositoryMocks.loadActiveListings.mockResolvedValue(skipped);

    const result = await evaluateDeals();

    expect(result).toMatchObject({ evaluated: 300, unchanged: 300, activated: 0, candidates: 0, expired: 0, errors: [] });
    expect(repositoryMocks.findExistingDeal).not.toHaveBeenCalled();
    expect(repositoryMocks.loadRecentPriceHistory).not.toHaveBeenCalled();
    expect(repositoryMocks.upsertQualifyingDeal).not.toHaveBeenCalled();
    expect(repositoryMocks.expireDeal).not.toHaveBeenCalled();
  });

  it("a normal listing alongside skipped ones is still looked up and evaluated exactly once", async () => {
    repositoryMocks.loadActiveListings.mockResolvedValue([SHOPEE, WEB, LISTING]);
    repositoryMocks.upsertQualifyingDeal.mockResolvedValue("deal-normal");
    assessDealMock.mockReturnValue(QUALIFYING_ACTIVE_ASSESSMENT);

    const result = await evaluateDeals();

    expect(repositoryMocks.findExistingDeal).toHaveBeenCalledTimes(1);
    expect(repositoryMocks.findExistingDeal).toHaveBeenCalledWith(LISTING.listingId);
    expect(repositoryMocks.loadRecentPriceHistory).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ evaluated: 3, activated: 1, unchanged: 2 });
  });

  it("manual-deal protection is intact for a listing the sweep DOES manage: it is looked up, then left untouched", async () => {
    repositoryMocks.loadActiveListings.mockResolvedValue([LISTING]);
    repositoryMocks.findExistingDeal.mockResolvedValue({ id: "deal-m", status: "active", startsAt: "2026-01-01T00:00:00Z", managementSource: "manual" });

    const result = await evaluateDeals();

    expect(repositoryMocks.findExistingDeal).toHaveBeenCalledWith(LISTING.listingId);
    expect(result).toMatchObject({ unchanged: 1, activated: 0, expired: 0 });
    expect(repositoryMocks.loadRecentPriceHistory).not.toHaveBeenCalled();
    expect(repositoryMocks.upsertQualifyingDeal).not.toHaveBeenCalled();
    expect(repositoryMocks.expireDeal).not.toHaveBeenCalled();
  });

  it("generic behaviour for a managed listing is unchanged: a non-qualifying listing with an existing automated deal is still expired", async () => {
    repositoryMocks.loadActiveListings.mockResolvedValue([LISTING]);
    repositoryMocks.findExistingDeal.mockResolvedValue({ id: "deal-a", status: "active", startsAt: "2026-01-01T00:00:00Z", managementSource: "automated" });
    assessDealMock.mockReturnValue({ ...QUALIFYING_ACTIVE_ASSESSMENT, qualifies: false, status: null });

    const result = await evaluateDeals();

    expect(result.expired).toBe(1);
    expect(repositoryMocks.expireDeal).toHaveBeenCalledTimes(1);
  });
});

describe("evaluateDeals — shopee listings are never evaluated by the generic price-history path", () => {
  const SHOPEE_LISTING = { ...LISTING, listingId: "shopee-listing", marketplaceId: "marketplace-shopee", marketplaceSlug: "shopee" };

  it("creates, activates and expires nothing for a shopee listing even with a qualifying price-history drop", async () => {
    repositoryMocks.loadActiveListings.mockResolvedValue([SHOPEE_LISTING]);
    assessDealMock.mockReturnValue(QUALIFYING_ACTIVE_ASSESSMENT);

    const result = await evaluateDeals();

    expect(result).toMatchObject({ evaluated: 1, activated: 0, candidates: 0, expired: 0, unchanged: 1 });
    expect(repositoryMocks.upsertQualifyingDeal).not.toHaveBeenCalled();
    expect(repositoryMocks.expireDeal).not.toHaveBeenCalled();
    expect(repositoryMocks.loadRecentPriceHistory).not.toHaveBeenCalled();
    expect(autoQueueMock).not.toHaveBeenCalled();
  });

  it("does not expire an existing automated, market-verified shopee deal just because price history shows no drop", async () => {
    repositoryMocks.loadActiveListings.mockResolvedValue([SHOPEE_LISTING]);
    repositoryMocks.findExistingDeal.mockResolvedValue({ id: "deal-x", status: "active", startsAt: "2026-01-01T00:00:00.000Z", managementSource: "automated" });
    findPreviousDistinctPriceMock.mockReturnValue(null);

    await evaluateDeals();

    expect(repositoryMocks.expireDeal).not.toHaveBeenCalled();
  });

  it("a non-shopee listing in the same pass is still evaluated and activated exactly as before", async () => {
    repositoryMocks.loadActiveListings.mockResolvedValue([SHOPEE_LISTING, { ...LISTING, marketplaceSlug: "lazada" }]);
    repositoryMocks.upsertQualifyingDeal.mockResolvedValue("deal-lazada");
    assessDealMock.mockReturnValue(QUALIFYING_ACTIVE_ASSESSMENT);

    const result = await evaluateDeals();

    expect(result).toMatchObject({ evaluated: 2, activated: 1, unchanged: 1 });
    expect(repositoryMocks.upsertQualifyingDeal).toHaveBeenCalledTimes(1);
    expect(repositoryMocks.upsertQualifyingDeal).toHaveBeenCalledWith(expect.objectContaining({ listingId: "listing-1", status: "active" }), null);
  });
});

describe("evaluateDeals — social candidate generation failure doesn't fail deal evaluation", () => {
  it("still returns a normal, error-free result when autoQueueSocialCandidatesForActivatedDeals rejects", async () => {
    repositoryMocks.loadActiveListings.mockResolvedValue([LISTING]);
    repositoryMocks.upsertQualifyingDeal.mockResolvedValue("deal-1");
    assessDealMock.mockReturnValue(QUALIFYING_ACTIVE_ASSESSMENT);
    autoQueueMock.mockRejectedValue(new Error("automation blew up"));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await evaluateDeals();

    expect(result.errors).toEqual([]);
    expect(result.activated).toBe(1);
    expect(result.evaluated).toBe(1);

    consoleErrorSpy.mockRestore();
  });

  it("still returns a normal result when autoQueueSocialCandidatesForActivatedDeals throws synchronously", async () => {
    repositoryMocks.loadActiveListings.mockResolvedValue([LISTING]);
    repositoryMocks.upsertQualifyingDeal.mockResolvedValue("deal-1");
    assessDealMock.mockReturnValue(QUALIFYING_ACTIVE_ASSESSMENT);
    autoQueueMock.mockImplementation(() => {
      throw new Error("synchronous boom");
    });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await evaluateDeals();

    expect(result.errors).toEqual([]);
    expect(result.activated).toBe(1);

    consoleErrorSpy.mockRestore();
  });

  it("evaluates every other listing normally even when one listing's own evaluation throws", async () => {
    const secondListing = { listingId: "listing-2", marketplaceId: TRUSTED_MARKETPLACE_ID, currentPrice: 199, rating: 4, reviewCount: 50 };
    repositoryMocks.loadActiveListings.mockResolvedValue([LISTING, secondListing]);
    repositoryMocks.findExistingDeal.mockImplementation((listingId: string) =>
      listingId === "listing-1" ? Promise.reject(new Error("db down")) : Promise.resolve(null)
    );
    repositoryMocks.upsertQualifyingDeal.mockResolvedValue("deal-2");
    assessDealMock.mockReturnValue(QUALIFYING_ACTIVE_ASSESSMENT);
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await evaluateDeals();

    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].listingId).toBe("listing-1");
    expect(result.activated).toBe(1);
    expect(autoQueueMock).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });
});

const WEB_CRAWL_LISTING = {
  listingId: "listing-web-1",
  marketplaceId: WEB_CRAWL_MARKETPLACE_ID,
  currentPrice: 599,
  rating: null,
  reviewCount: null,
};

const QUALIFYING_HIGH_SCORE_ASSESSMENT = {
  qualifies: true,
  status: "active" as const,
  score: 95,
  discountPercent: 42,
  savingsAmount: 300,
  components: { priceDrop: 60, savings: 20, rating: 7.5, reviews: 8 },
  reason: {
    algorithmVersion: "v1",
    previousPrice: 899,
    currentPrice: 599,
    savingsAmount: 300,
    discountPercent: 42,
    components: { priceDrop: 60, savings: 20, rating: 7.5, reviews: 8 },
  },
};

describe("evaluateDeals — Step 1: web-crawl listings are skipped ENTIRELY (exclusive AI-gated pipeline)", () => {
  it("never creates a deal for a web-crawl listing that would otherwise qualify at a high score — no evaluateDeals()-driven path exists for web-crawl anymore", async () => {
    repositoryMocks.loadActiveListings.mockResolvedValue([WEB_CRAWL_LISTING]);
    findPreviousDistinctPriceMock.mockReturnValue(899);
    assessDealMock.mockReturnValue(QUALIFYING_HIGH_SCORE_ASSESSMENT);

    const result = await evaluateDeals();

    expect(result.activated).toBe(0);
    expect(result.candidates).toBe(0);
    expect(result.unchanged).toBe(1);
    // The listing is skipped BEFORE price history is even consulted —
    // assessDeal/findPreviousDistinctPrice are never called for it at all.
    expect(findPreviousDistinctPriceMock).not.toHaveBeenCalled();
    expect(assessDealMock).not.toHaveBeenCalled();
    expect(repositoryMocks.upsertQualifyingDeal).not.toHaveBeenCalled();
    expect(autoQueueMock).not.toHaveBeenCalled();
  });

  it("never expires an existing web-crawl candidate/active deal either — expiry is now the dedicated pipeline's own job", async () => {
    repositoryMocks.loadActiveListings.mockResolvedValue([WEB_CRAWL_LISTING]);
    repositoryMocks.findExistingDeal.mockResolvedValue({
      id: "deal-web-1",
      status: "candidate",
      startsAt: "2026-01-01T00:00:00Z",
      managementSource: "automated",
    });

    const result = await evaluateDeals();

    expect(result.expired).toBe(0);
    expect(result.unchanged).toBe(1);
    expect(repositoryMocks.expireDeal).not.toHaveBeenCalled();
    expect(repositoryMocks.upsertQualifyingDeal).not.toHaveBeenCalled();
    // The source-policy skip now happens BEFORE any lookup: an automated
    // existing deal that would be eligible for expiry under the old
    // behaviour is never even loaded.
    expect(repositoryMocks.findExistingDeal).not.toHaveBeenCalled();
    expect(repositoryMocks.loadRecentPriceHistory).not.toHaveBeenCalled();
  });

  it("a manually-managed web-crawl deal is still left untouched (manual-takeover check still runs first, for any source)", async () => {
    repositoryMocks.loadActiveListings.mockResolvedValue([WEB_CRAWL_LISTING]);
    repositoryMocks.findExistingDeal.mockResolvedValue({
      id: "deal-web-1",
      status: "active",
      startsAt: "2026-01-01T00:00:00Z",
      managementSource: "manual",
    });

    const result = await evaluateDeals();

    expect(result.unchanged).toBe(1);
    expect(repositoryMocks.expireDeal).not.toHaveBeenCalled();
    expect(repositoryMocks.upsertQualifyingDeal).not.toHaveBeenCalled();
  });
});

describe("evaluateDeals — existing (non-web-crawl) source behavior is unchanged (regression)", () => {
  it("still lets a trusted marketplace source's qualifying deal reach 'active' and generate a social candidate", async () => {
    repositoryMocks.loadActiveListings.mockResolvedValue([LISTING]);
    repositoryMocks.upsertQualifyingDeal.mockResolvedValue("deal-1");
    findPreviousDistinctPriceMock.mockReturnValue(749);
    assessDealMock.mockReturnValue(QUALIFYING_ACTIVE_ASSESSMENT);

    const result = await evaluateDeals();

    expect(result.activated).toBe(1);
    expect(repositoryMocks.upsertQualifyingDeal).toHaveBeenCalledWith(
      expect.objectContaining({ status: "active" }),
      null
    );
    expect(autoQueueMock).toHaveBeenCalledTimes(1);
  });

  it("does not classify a listing as web-crawl-sourced merely because SOME marketplace in the catalog is web-crawl — the check is scoped per listing", async () => {
    repositoryMocks.loadWebCrawlMarketplaceIds.mockResolvedValue(new Set([WEB_CRAWL_MARKETPLACE_ID]));
    repositoryMocks.loadActiveListings.mockResolvedValue([LISTING, WEB_CRAWL_LISTING]);
    repositoryMocks.upsertQualifyingDeal.mockImplementation((input: { listingId: string }) =>
      Promise.resolve(input.listingId === LISTING.listingId ? "deal-1" : "deal-web-1")
    );
    findPreviousDistinctPriceMock.mockReturnValue(899);
    assessDealMock.mockReturnValue(QUALIFYING_HIGH_SCORE_ASSESSMENT);

    const result = await evaluateDeals();

    // LISTING (trusted) is still fully managed by this pass; WEB_CRAWL_LISTING
    // is skipped entirely (Step 1) rather than becoming a "candidate" here —
    // only ONE upsertQualifyingDeal call total, for LISTING.
    expect(result.activated).toBe(1);
    expect(result.candidates).toBe(0);
    expect(result.unchanged).toBe(1);
    expect(repositoryMocks.upsertQualifyingDeal).toHaveBeenCalledTimes(1);
    expect(repositoryMocks.upsertQualifyingDeal).toHaveBeenCalledWith(
      expect.objectContaining({ listingId: LISTING.listingId }),
      null
    );
    expect(autoQueueMock).toHaveBeenCalledWith([expect.objectContaining({ dealId: "deal-1" })]);
  });
});
