import { beforeEach, describe, expect, it, vi } from "vitest";

const { repositoryMocks, autoQueueMock, assessDealMock, findPreviousDistinctPriceMock } = vi.hoisted(() => ({
  repositoryMocks: {
    loadActiveListings: vi.fn(),
    loadRecentPriceHistory: vi.fn(),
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

const LISTING = { listingId: "listing-1", currentPrice: 649, rating: 4.5, reviewCount: 100 };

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
    const secondListing = { listingId: "listing-2", currentPrice: 199, rating: 4, reviewCount: 50 };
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
