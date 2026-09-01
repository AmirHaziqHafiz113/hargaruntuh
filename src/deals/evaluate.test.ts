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
    // A manual takeover is checked first and would also short-circuit —
    // this asserts the SOURCE-POLICY skip specifically, by using an
    // automated existing deal that would otherwise be eligible for
    // expiry under the OLD (pre-Step-1) behavior.
    expect(repositoryMocks.findExistingDeal).toHaveBeenCalledWith(WEB_CRAWL_LISTING.listingId);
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
