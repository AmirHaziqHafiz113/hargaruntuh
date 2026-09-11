import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  repositoryMocks,
  websiteRepositoryMocks,
  safeFetchTextMock,
  extractProductFromHtmlMock,
  checkWebCrawlSourceReadinessMock,
  normalizeRetailerCatalogItemMock,
  validateListingMock,
  persistListingMock,
  insertPriceHistoryMock,
  shouldRecordPriceHistorySnapshotMock,
  resolveMerchantIdMock,
  autoQueueMock,
} = vi.hoisted(() => ({
  repositoryMocks: {
    loadWebsiteCandidateForVerification: vi.fn(),
    promoteVerifiedCandidateToActive: vi.fn(),
    expireDeal: vi.fn(),
  },
  websiteRepositoryMocks: {
    patchDealReason: vi.fn(),
    refreshDealFacts: vi.fn(),
    rejectDealAsNotWorthPublishing: vi.fn(),
  },
  safeFetchTextMock: vi.fn(),
  extractProductFromHtmlMock: vi.fn(),
  checkWebCrawlSourceReadinessMock: vi.fn(),
  normalizeRetailerCatalogItemMock: vi.fn(),
  validateListingMock: vi.fn(),
  persistListingMock: vi.fn(),
  insertPriceHistoryMock: vi.fn(),
  shouldRecordPriceHistorySnapshotMock: vi.fn(),
  resolveMerchantIdMock: vi.fn(),
  autoQueueMock: vi.fn(),
}));

vi.mock("./repository", () => repositoryMocks);
vi.mock("./website-repository", () => websiteRepositoryMocks);
vi.mock("@/ingestion/adapters/web-crawl/discovery/fetch", () => ({
  safeFetchText: safeFetchTextMock,
  createSingleFetchBudget: (maxRedirects: number) => ({ remaining: maxRedirects + 1 }),
}));
vi.mock("@/ingestion/adapters/web-crawl/extract", () => ({ extractProductFromHtml: extractProductFromHtmlMock }));
vi.mock("@/ingestion/adapters/web-crawl/configuration", () => ({ checkWebCrawlSourceReadiness: checkWebCrawlSourceReadinessMock }));
vi.mock("@/ingestion/adapters/web-crawl/normalize", () => ({ normalizeRetailerCatalogItem: normalizeRetailerCatalogItemMock }));
vi.mock("@/ingestion", () => ({
  validateListing: validateListingMock,
  persistListing: persistListingMock,
  insertPriceHistory: insertPriceHistoryMock,
  shouldRecordPriceHistorySnapshot: shouldRecordPriceHistorySnapshotMock,
  resolveMerchantId: resolveMerchantIdMock,
}));
vi.mock("@/social/automation/queue-service", () => ({ autoQueueSocialCandidatesForActivatedDeals: autoQueueMock }));

import { verifyWebsiteDealCandidate } from "./verify-website-candidate";
import type { DealJudge, DealJudgeVerdict } from "@/watcher/types";

const BASE_CANDIDATE = {
  dealId: "deal-1",
  dealStatus: "candidate",
  managementSource: "automated" as const,
  dealStartsAt: "2026-01-01T00:00:00Z",
  dealCurrentPrice: 599,
  previousObservedPrice: 899,
  dealReason: { evidenceType: "OBSERVED_DROP", eventType: "NEW_DEAL" } as Record<string, unknown> | null,
  listingId: "listing-1",
  listingIsActive: true,
  listingTitle: "Widget",
  listingExternalProductId: "SKU-1",
  listingProductUrl: "https://www.example.com/product/widget",
  affiliateAvailable: false,
  listingCurrency: "MYR",
  rating: 4.5,
  reviewCount: 100,
  marketplaceId: "marketplace-1",
  marketplaceSlug: "example-retailer",
  marketplaceName: "Example Retailer",
  sourceType: "web-crawl",
  sourceIsActive: true,
  sourceId: "source-1",
  sourceConfiguration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
};

const READY_CONFIG = { ready: true as const, configuration: { version: 1 as const, rootUrl: "https://www.example.com/", hostname: "www.example.com" } };

function extraction(overrides: {
  confirmedProduct?: boolean;
  externalProductId?: string;
  priceObservable?: boolean;
  currentPrice?: number | null;
  currency?: string;
  referencePrice?: number | null;
} = {}) {
  return {
    item: {
      externalProductId: overrides.externalProductId ?? "SKU-1",
      externalVariantId: null,
      externalMerchantId: "example-retailer",
      title: "Widget",
      productUrl: BASE_CANDIDATE.listingProductUrl,
      imageUrl: null,
      sku: "SKU-1",
      availability: "in_stock",
      brand: null,
      category: null,
      extractionMethod: "json-ld",
    },
    confirmation: {
      outcome: overrides.confirmedProduct === false ? "not_product" : "confirmed_product",
      confirmedProduct: overrides.confirmedProduct ?? true,
      confirmationConfidence: 0.9,
      confirmationEvidence: [],
    },
    price: {
      status: overrides.priceObservable === false ? "unavailable" : "observable",
      priceObservable: overrides.priceObservable ?? true,
      currentPrice: overrides.currentPrice === undefined ? 599 : overrides.currentPrice,
      referencePrice: "referencePrice" in overrides ? overrides.referencePrice : 999,
      currency: overrides.currency ?? "MYR",
      priceReason: "ok",
    },
    reasons: [],
  };
}

function fakeJudge(verdict: DealJudgeVerdict): DealJudge {
  return { evaluate: vi.fn().mockResolvedValue(verdict) };
}

const STRONG_DEAL_VERDICT: DealJudgeVerdict = { verdict: "STRONG_DEAL", score: 91, reason: "Deep discount on a popular item." };
const WATCH_VERDICT: DealJudgeVerdict = { verdict: "WATCH", score: 40, reason: "Modest saving, worth tracking." };
const IGNORE_VERDICT: DealJudgeVerdict = { verdict: "IGNORE", score: 5, reason: "Trivial saving." };

beforeEach(() => {
  vi.clearAllMocks();
  repositoryMocks.loadWebsiteCandidateForVerification.mockResolvedValue(BASE_CANDIDATE);
  checkWebCrawlSourceReadinessMock.mockReturnValue(READY_CONFIG);
  autoQueueMock.mockResolvedValue(undefined);
  websiteRepositoryMocks.refreshDealFacts.mockResolvedValue(undefined);
  websiteRepositoryMocks.patchDealReason.mockResolvedValue(undefined);
  websiteRepositoryMocks.rejectDealAsNotWorthPublishing.mockResolvedValue(undefined);
  // Mirrors the real function's priceChanged passthrough — the dedicated
  // weekly-snapshot timing scenarios are covered separately in
  // src/ingestion/shouldRecordPriceHistorySnapshot.test.ts.
  shouldRecordPriceHistorySnapshotMock.mockImplementation(async (_listingId: string, priceChanged: boolean) => priceChanged);
});

describe("verifyWebsiteDealCandidate — eligibility (task item 2)", () => {
  it("rejects when the deal cannot be found", async () => {
    repositoryMocks.loadWebsiteCandidateForVerification.mockResolvedValue(null);

    expect(await verifyWebsiteDealCandidate("missing")).toEqual({ status: "not_eligible", reason: "not_found" });
    expect(safeFetchTextMock).not.toHaveBeenCalled();
  });

  it("rejects an already-active deal", async () => {
    repositoryMocks.loadWebsiteCandidateForVerification.mockResolvedValue({ ...BASE_CANDIDATE, dealStatus: "active" });

    expect(await verifyWebsiteDealCandidate("deal-1")).toEqual({ status: "not_eligible", reason: "not_candidate" });
    expect(safeFetchTextMock).not.toHaveBeenCalled();
  });

  it("rejects a manually managed deal", async () => {
    repositoryMocks.loadWebsiteCandidateForVerification.mockResolvedValue({ ...BASE_CANDIDATE, managementSource: "manual" });

    expect(await verifyWebsiteDealCandidate("deal-1")).toEqual({ status: "not_eligible", reason: "not_automated" });
    expect(safeFetchTextMock).not.toHaveBeenCalled();
  });

  it("rejects a candidate from a trusted (non-web-crawl) marketplace source", async () => {
    repositoryMocks.loadWebsiteCandidateForVerification.mockResolvedValue({ ...BASE_CANDIDATE, sourceType: "api" });

    expect(await verifyWebsiteDealCandidate("deal-1")).toEqual({ status: "not_eligible", reason: "not_website_source" });
    expect(safeFetchTextMock).not.toHaveBeenCalled();
  });

  it("rejects an inactive listing", async () => {
    repositoryMocks.loadWebsiteCandidateForVerification.mockResolvedValue({ ...BASE_CANDIDATE, listingIsActive: false });

    expect(await verifyWebsiteDealCandidate("deal-1")).toEqual({ status: "not_eligible", reason: "listing_inactive" });
  });

  it("rejects an inactive source", async () => {
    repositoryMocks.loadWebsiteCandidateForVerification.mockResolvedValue({ ...BASE_CANDIDATE, sourceIsActive: false });

    expect(await verifyWebsiteDealCandidate("deal-1")).toEqual({ status: "not_eligible", reason: "source_inactive" });
  });

  it("allows an eligible website candidate through to the re-fetch stage", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: false, reason: "timeout" });

    const result = await verifyWebsiteDealCandidate("deal-1");

    expect(result.status).toBe("ok");
    expect(safeFetchTextMock).toHaveBeenCalledTimes(1);
  });
});

describe("verifyWebsiteDealCandidate — deterministic re-check outcomes (Part 9)", () => {
  it("fails on a product identity mismatch, without touching the AI judge, promotion, or social", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ externalProductId: "SKU-DIFFERENT", currentPrice: 599 }));
    const judge = fakeJudge(STRONG_DEAL_VERDICT);

    const result = await verifyWebsiteDealCandidate("deal-1", { judge });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("failed");
    expect(result.result.reason).toBe("Product identity mismatch");
    expect(result.result.facts.identityMatched).toBe(false);
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(repositoryMocks.promoteVerifiedCandidateToActive).not.toHaveBeenCalled();
    expect(autoQueueMock).not.toHaveBeenCalled();
  });

  it("expires the candidate when the price recovered and no longer qualifies — never reaches the AI judge", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 899 })); // back to the previously observed price — 0% drop
    repositoryMocks.expireDeal.mockResolvedValue(undefined);
    const judge = fakeJudge(STRONG_DEAL_VERDICT);

    const result = await verifyWebsiteDealCandidate("deal-1", { judge });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("expired");
    expect(result.result.reason).toBe("Price recovered — no longer qualifies");
    expect(result.result.promoted).toBe(false);
    expect(repositoryMocks.expireDeal).toHaveBeenCalledWith(
      expect.objectContaining({ id: "deal-1", managementSource: "automated" })
    );
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(repositoryMocks.promoteVerifiedCandidateToActive).not.toHaveBeenCalled();
    expect(autoQueueMock).not.toHaveBeenCalled();
  });

  it("is inconclusive on a fetch failure (generic network error), and never writes anything", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: false, reason: "network_error" });

    const result = await verifyWebsiteDealCandidate("deal-1", { judge: fakeJudge(STRONG_DEAL_VERDICT) });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("inconclusive");
    expect(repositoryMocks.promoteVerifiedCandidateToActive).not.toHaveBeenCalled();
    expect(repositoryMocks.expireDeal).not.toHaveBeenCalled();
    expect(persistListingMock).not.toHaveBeenCalled();
  });

  it("is inconclusive when the retailer responds 403/429 (surfaced as an http_error reason)", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: false, reason: "http_error", httpStatus: 429 });

    const result = await verifyWebsiteDealCandidate("deal-1", { judge: fakeJudge(STRONG_DEAL_VERDICT) });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("inconclusive");
  });

  it("is inconclusive when the page can no longer be re-confirmed as a product (extraction failure)", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ confirmedProduct: false }));

    const result = await verifyWebsiteDealCandidate("deal-1", { judge: fakeJudge(STRONG_DEAL_VERDICT) });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("inconclusive");
    expect(result.result.facts.productConfirmed).toBe(false);
  });

  it("is inconclusive when no current price is observable (e.g. out of stock with no price)", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ priceObservable: false, currentPrice: null }));

    const result = await verifyWebsiteDealCandidate("deal-1", { judge: fakeJudge(STRONG_DEAL_VERDICT) });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("inconclusive");
    expect(repositoryMocks.promoteVerifiedCandidateToActive).not.toHaveBeenCalled();
  });

  it("rejects with a currency mismatch rather than comparing numbers across currencies", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 599, currency: "SGD" }));

    const result = await verifyWebsiteDealCandidate("deal-1", { judge: fakeJudge(STRONG_DEAL_VERDICT) });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("failed");
    expect(result.result.reason).toBe("Currency mismatch between the re-fetch and the stored listing");
    expect(repositoryMocks.promoteVerifiedCandidateToActive).not.toHaveBeenCalled();
  });
});

describe("verifyWebsiteDealCandidate — AI Deal Judge gate (Step 1 Part 9/10/15)", () => {
  it("STRONG_DEAL at/above the activation threshold promotes and queues social", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 599 }));
    repositoryMocks.promoteVerifiedCandidateToActive.mockResolvedValue({
      dealId: "deal-1",
      score: 91,
      discountPercent: 33,
      savingsAmount: 300,
      currentPrice: 599,
      referencePrice: 899,
    });
    const judge = fakeJudge(STRONG_DEAL_VERDICT);

    const result = await verifyWebsiteDealCandidate("deal-1", { judge });

    expect(judge.evaluate).toHaveBeenCalledWith(
      expect.objectContaining({
        currentPrice: 599,
        referencePrice: 899,
        discountPercent: 33.37,
        retailer: { sourceId: "source-1", marketplaceSlug: "example-retailer", name: "Example Retailer" },
        evidenceType: "OBSERVED_DROP",
        eventType: "NEW_DEAL",
      })
    );
    expect(result).toEqual({
      status: "ok",
      result: {
        outcome: "activated",
        reason: "AI judged STRONG_DEAL (score 91) — activated",
        facts: {
          previousObservedPrice: 899,
          candidatePrice: 599,
          refetchedPrice: 599,
          productConfirmed: true,
          identityMatched: true,
          judgeVerdict: "STRONG_DEAL",
          judgeScore: 91,
        },
        promoted: true,
      },
    });
    expect(websiteRepositoryMocks.refreshDealFacts).toHaveBeenCalledWith("deal-1", expect.objectContaining({ currentPrice: 599, score: 91 }));
    expect(websiteRepositoryMocks.patchDealReason).toHaveBeenCalledWith("deal-1", { aiJudge: expect.objectContaining({ verdict: "STRONG_DEAL", score: 91 }) });
    expect(repositoryMocks.promoteVerifiedCandidateToActive).toHaveBeenCalledWith("deal-1");
    expect(autoQueueMock).toHaveBeenCalledTimes(1);
    expect(websiteRepositoryMocks.rejectDealAsNotWorthPublishing).not.toHaveBeenCalled();
  });

  it("STRONG_DEAL below the configured score threshold stays a candidate — never activates", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 599 }));
    const judge = fakeJudge({ verdict: "STRONG_DEAL", score: 40, reason: "borderline" });

    const result = await verifyWebsiteDealCandidate("deal-1", { judge });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("watch");
    expect(result.result.promoted).toBe(false);
    expect(repositoryMocks.promoteVerifiedCandidateToActive).not.toHaveBeenCalled();
    expect(autoQueueMock).not.toHaveBeenCalled();
  });

  it("WATCH keeps the deal a candidate internally — no promotion, no rejection, no public visibility", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 599 }));
    const judge = fakeJudge(WATCH_VERDICT);

    const result = await verifyWebsiteDealCandidate("deal-1", { judge });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("watch");
    expect(result.result.reason).toBe("AI judged WATCH: Modest saving, worth tracking.");
    expect(result.result.promoted).toBe(false);
    expect(repositoryMocks.promoteVerifiedCandidateToActive).not.toHaveBeenCalled();
    expect(websiteRepositoryMocks.rejectDealAsNotWorthPublishing).not.toHaveBeenCalled();
    expect(websiteRepositoryMocks.patchDealReason).toHaveBeenCalledWith("deal-1", { aiJudge: expect.objectContaining({ verdict: "WATCH" }) });
    expect(autoQueueMock).not.toHaveBeenCalled();
  });

  it("IGNORE rejects the deal (existing `rejected` status, never a new one) — never promoted, never social-queued", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 599 }));
    const judge = fakeJudge(IGNORE_VERDICT);

    const result = await verifyWebsiteDealCandidate("deal-1", { judge });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("rejected");
    expect(result.result.reason).toBe("AI judged not worth publishing: Trivial saving.");
    expect(websiteRepositoryMocks.rejectDealAsNotWorthPublishing).toHaveBeenCalledWith(
      expect.objectContaining({ id: "deal-1", managementSource: "automated" }),
      { aiJudge: expect.objectContaining({ verdict: "IGNORE", score: 5 }) }
    );
    expect(repositoryMocks.promoteVerifiedCandidateToActive).not.toHaveBeenCalled();
    expect(websiteRepositoryMocks.patchDealReason).not.toHaveBeenCalled();
    expect(autoQueueMock).not.toHaveBeenCalled();
  });

  it("an AI-unavailable verdict (WATCH, score 0) degrades to 'watch' — never activates, never rejects", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 599 }));
    const judge = fakeJudge({ verdict: "WATCH", score: 0, reason: "AI Deal Judge unavailable — retained for later re-judging." });

    const result = await verifyWebsiteDealCandidate("deal-1", { judge });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("watch");
    expect(repositoryMocks.promoteVerifiedCandidateToActive).not.toHaveBeenCalled();
    expect(websiteRepositoryMocks.rejectDealAsNotWorthPublishing).not.toHaveBeenCalled();
  });

  it("reports promoted: false without a thrown error when the conditional promotion loses the race (already changed)", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 599 }));
    repositoryMocks.promoteVerifiedCandidateToActive.mockResolvedValue(null);
    const judge = fakeJudge(STRONG_DEAL_VERDICT);

    const result = await verifyWebsiteDealCandidate("deal-1", { judge });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("watch");
    expect(result.result.promoted).toBe(false);
    expect(autoQueueMock).not.toHaveBeenCalled();
  });

  it("defaults to a real DeepSeek judge when none is supplied — never throws, degrades safely with no API key configured in tests", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 599 }));

    const result = await verifyWebsiteDealCandidate("deal-1");

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    // No DEEPSEEK_API_KEY in the test environment -> AI-unavailable -> safe WATCH default, never a crash.
    expect(result.result.outcome).toBe("watch");
    expect(repositoryMocks.promoteVerifiedCandidateToActive).not.toHaveBeenCalled();
  });
});

const RETAILER_REFERENCE_CANDIDATE = {
  ...BASE_CANDIDATE,
  dealCurrentPrice: 2199,
  // Post-fix (website-candidate.ts's own referenceUsed fix): a
  // RETAILER_REFERENCE candidate's stored `deals.reference_price` is the
  // RETAILER's own reference price (2999), never Cheapskit's own
  // previousObservedPrice (2199 in production — which merely equalled
  // currentPrice, i.e. no genuine drop at all).
  previousObservedPrice: 2999,
  dealReason: {
    evidenceType: "RETAILER_REFERENCE",
    eventType: "NEW_DEAL",
    // Cheapskit's OWN true previously observed price, preserved separately
    // in reason jsonb — distinct from the reference_price column above.
    previousObservedPrice: 2199,
    retailerReferencePrice: 2999,
  } as Record<string, unknown> | null,
};

describe("verifyWebsiteDealCandidate — evidence-aware second-stage qualification (second-stage 'Price recovered' false-expiry follow-up)", () => {
  it("production-shape regression test: a RETAILER_REFERENCE candidate (current=2199, reference=2999, previousObservedPrice=2199 — no genuine historical drop) is NOT expired when the fresh re-fetch still shows the SAME retailer reference/list price relationship — DealJudge is reached exactly once, and a STRONG_DEAL verdict activates it", async () => {
    repositoryMocks.loadWebsiteCandidateForVerification.mockResolvedValue(RETAILER_REFERENCE_CANDIDATE);
    safeFetchTextMock.mockResolvedValue({ ok: true, url: RETAILER_REFERENCE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 2199, referencePrice: 2999 }));
    repositoryMocks.promoteVerifiedCandidateToActive.mockResolvedValue({
      dealId: "deal-1",
      score: 88,
      discountPercent: 26.68,
      savingsAmount: 800,
      currentPrice: 2199,
      referencePrice: 2999,
    });
    const judge = fakeJudge({ verdict: "STRONG_DEAL", score: 88, reason: "Meaningful retailer-reference discount." });

    const result = await verifyWebsiteDealCandidate("deal-1", { judge });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).not.toBe("expired");
    expect(repositoryMocks.expireDeal).not.toHaveBeenCalled();
    expect(judge.evaluate).toHaveBeenCalledTimes(1);
    expect(judge.evaluate).toHaveBeenCalledWith(
      expect.objectContaining({
        currentPrice: 2199,
        referencePrice: 2999,
        savingsAmount: 800,
        evidenceType: "RETAILER_REFERENCE",
      })
    );
    const judgeCallArg = (judge.evaluate as ReturnType<typeof vi.fn>).mock.calls[0][0];

    expect(judgeCallArg.discountPercent).toBeCloseTo(26.7, 0);
    expect(result.result.outcome).toBe("activated");
    expect(result.result.promoted).toBe(true);
  });

  it("retailer-reference recovery test: fresh current=2999 equals the fresh reference=2999 (the retailer's own discount disappeared) — expires, with a reason that names the retailer reference/list-price discount, and DealJudge is never called", async () => {
    repositoryMocks.loadWebsiteCandidateForVerification.mockResolvedValue(RETAILER_REFERENCE_CANDIDATE);
    safeFetchTextMock.mockResolvedValue({ ok: true, url: RETAILER_REFERENCE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 2999, referencePrice: 2999 }));
    repositoryMocks.expireDeal.mockResolvedValue(undefined);
    const judge = fakeJudge(STRONG_DEAL_VERDICT);

    const result = await verifyWebsiteDealCandidate("deal-1", { judge });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("expired");
    expect(result.result.reason).toBe("Price recovered — the retailer's reference/list-price discount no longer holds");
    expect(repositoryMocks.expireDeal).toHaveBeenCalledWith(expect.objectContaining({ id: "deal-1" }));
    expect(judge.evaluate).not.toHaveBeenCalled();
  });

  it("observed-drop recovery test: preserves pre-existing historical-drop behavior unchanged — evidenceType=OBSERVED_DROP, previousObservedPrice=2999, fresh current recovers to 2999 -> expires, never reaches DealJudge, regardless of the retailer's own re-fetched referencePrice", async () => {
    const observedDropCandidate = {
      ...BASE_CANDIDATE,
      dealCurrentPrice: 2199,
      previousObservedPrice: 2999,
      dealReason: { evidenceType: "OBSERVED_DROP", eventType: "NEW_DEAL", previousObservedPrice: 2999 } as Record<string, unknown> | null,
    };

    repositoryMocks.loadWebsiteCandidateForVerification.mockResolvedValue(observedDropCandidate);
    safeFetchTextMock.mockResolvedValue({ ok: true, url: observedDropCandidate.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    // The retailer's own reference price is irrelevant to OBSERVED_DROP —
    // still 2999 here, deliberately identical to previousObservedPrice, to
    // prove it plays no role in this decision either way.
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 2999, referencePrice: 2999 }));
    repositoryMocks.expireDeal.mockResolvedValue(undefined);
    const judge = fakeJudge(STRONG_DEAL_VERDICT);

    const result = await verifyWebsiteDealCandidate("deal-1", { judge });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("expired");
    expect(result.result.reason).toBe("Price recovered — no longer qualifies");
    expect(judge.evaluate).not.toHaveBeenCalled();
  });

  it("missing-reference test: a RETAILER_REFERENCE candidate whose fresh extraction finds no credible reference price at all is neither falsely activated nor falsely expired — resolves to the existing safe 'inconclusive' outcome, writes nothing", async () => {
    repositoryMocks.loadWebsiteCandidateForVerification.mockResolvedValue(RETAILER_REFERENCE_CANDIDATE);
    safeFetchTextMock.mockResolvedValue({ ok: true, url: RETAILER_REFERENCE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 2199, referencePrice: null }));
    const judge = fakeJudge(STRONG_DEAL_VERDICT);

    const result = await verifyWebsiteDealCandidate("deal-1", { judge });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("inconclusive");
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(repositoryMocks.expireDeal).not.toHaveBeenCalled();
    expect(repositoryMocks.promoteVerifiedCandidateToActive).not.toHaveBeenCalled();
  });

  it("DealJudge input previousObservedPrice reflects Cheapskit's OWN history from deal.reason, distinct from the retailer-reference referencePrice", async () => {
    repositoryMocks.loadWebsiteCandidateForVerification.mockResolvedValue(RETAILER_REFERENCE_CANDIDATE);
    safeFetchTextMock.mockResolvedValue({ ok: true, url: RETAILER_REFERENCE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 2199, referencePrice: 2999 }));
    repositoryMocks.promoteVerifiedCandidateToActive.mockResolvedValue({
      dealId: "deal-1",
      score: 88,
      discountPercent: 26.68,
      savingsAmount: 800,
      currentPrice: 2199,
      referencePrice: 2999,
    });
    const judge = fakeJudge(STRONG_DEAL_VERDICT);

    await verifyWebsiteDealCandidate("deal-1", { judge });

    expect(judge.evaluate).toHaveBeenCalledWith(
      expect.objectContaining({ referencePrice: 2999, previousObservedPrice: 2199 })
    );
  });
});

describe("verifyWebsiteDealCandidate — price integrity (task item 4/14)", () => {
  it("never uses the retailer's re-fetched referencePrice/RRP as the comparison basis — only Cheapskit's own previously observed price", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    // The retailer's page now claims a wildly inflated "was" price via referencePrice — this must have zero effect.
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 599, referencePrice: 5000 }));
    repositoryMocks.promoteVerifiedCandidateToActive.mockResolvedValue({
      dealId: "deal-1",
      score: 91,
      discountPercent: 33,
      savingsAmount: 300,
      currentPrice: 599,
      referencePrice: 899,
    });
    const judge = fakeJudge(STRONG_DEAL_VERDICT);

    const result = await verifyWebsiteDealCandidate("deal-1", { judge });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    // Activated because 599 < Cheapskit's own observed 899 — not because of the fabricated 5000 RRP.
    expect(result.result.outcome).toBe("activated");
    expect(result.result.facts.previousObservedPrice).toBe(899);
    expect(judge.evaluate).toHaveBeenCalledWith(expect.objectContaining({ referencePrice: 899 }));
  });
});

describe("verifyWebsiteDealCandidate — refreshes listings/price_history when the re-fetched price differs (Step 1 Part 21)", () => {
  it("persists the newer price through the existing ingestion path before judging, keeping listings.current_price in sync", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 499 })); // lower than the candidate's own 599, still qualifies
    normalizeRetailerCatalogItemMock.mockReturnValue({
      marketplaceSlug: "example-retailer",
      externalProductId: "SKU-1",
      externalMerchantId: "example-retailer",
      merchantName: "Example Retailer",
      title: "Widget",
      currentPrice: 499,
      currency: "MYR",
      productUrl: BASE_CANDIDATE.listingProductUrl,
    });
    validateListingMock.mockReturnValue({ ok: true, value: { currentPrice: 499, currency: "MYR", originalPrice: undefined } });
    resolveMerchantIdMock.mockResolvedValue("merchant-1");
    persistListingMock.mockResolvedValue({ listingId: "listing-1", created: false, priceChanged: true });
    insertPriceHistoryMock.mockResolvedValue(undefined);
    repositoryMocks.promoteVerifiedCandidateToActive.mockResolvedValue({
      dealId: "deal-1",
      score: 91,
      discountPercent: 44,
      savingsAmount: 400,
      currentPrice: 499,
      referencePrice: 899,
    });
    const judge = fakeJudge(STRONG_DEAL_VERDICT);

    const result = await verifyWebsiteDealCandidate("deal-1", { judge });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("activated");
    expect(persistListingMock).toHaveBeenCalledTimes(1);
    expect(insertPriceHistoryMock).toHaveBeenCalledWith("listing-1", 499, undefined);
    expect(judge.evaluate).toHaveBeenCalledWith(expect.objectContaining({ currentPrice: 499 }));
    expect(repositoryMocks.expireDeal).not.toHaveBeenCalled();
  });

  it("skips the ingestion refresh entirely when the re-fetched price exactly matches the candidate's own recorded price", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 599 })); // matches BASE_CANDIDATE.dealCurrentPrice
    const judge = fakeJudge(WATCH_VERDICT);

    await verifyWebsiteDealCandidate("deal-1", { judge });

    expect(persistListingMock).not.toHaveBeenCalled();
  });
});
