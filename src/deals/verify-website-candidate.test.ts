import { beforeEach, describe, expect, it, vi } from "vitest";

const { repositoryMocks, safeFetchTextMock, extractProductFromHtmlMock, checkWebCrawlSourceReadinessMock, normalizeRetailerCatalogItemMock, validateListingMock, persistListingMock, insertPriceHistoryMock, resolveMerchantIdMock, autoQueueMock, evaluateDealsMock } =
  vi.hoisted(() => ({
    repositoryMocks: {
      loadWebsiteCandidateForVerification: vi.fn(),
      promoteVerifiedCandidateToActive: vi.fn(),
      expireDeal: vi.fn(),
    },
    safeFetchTextMock: vi.fn(),
    extractProductFromHtmlMock: vi.fn(),
    checkWebCrawlSourceReadinessMock: vi.fn(),
    normalizeRetailerCatalogItemMock: vi.fn(),
    validateListingMock: vi.fn(),
    persistListingMock: vi.fn(),
    insertPriceHistoryMock: vi.fn(),
    resolveMerchantIdMock: vi.fn(),
    autoQueueMock: vi.fn(),
    evaluateDealsMock: vi.fn(),
  }));

vi.mock("./repository", () => repositoryMocks);
vi.mock("./evaluate", () => ({ evaluateDeals: evaluateDealsMock }));
vi.mock("@/ingestion/adapters/web-crawl/discovery/fetch", () => ({ safeFetchText: safeFetchTextMock }));
vi.mock("@/ingestion/adapters/web-crawl/extract", () => ({ extractProductFromHtml: extractProductFromHtmlMock }));
vi.mock("@/ingestion/adapters/web-crawl/configuration", () => ({ checkWebCrawlSourceReadiness: checkWebCrawlSourceReadinessMock }));
vi.mock("@/ingestion/adapters/web-crawl/normalize", () => ({ normalizeRetailerCatalogItem: normalizeRetailerCatalogItemMock }));
vi.mock("@/ingestion", () => ({
  validateListing: validateListingMock,
  persistListing: persistListingMock,
  insertPriceHistory: insertPriceHistoryMock,
  resolveMerchantId: resolveMerchantIdMock,
}));
vi.mock("@/social/automation/queue-service", () => ({ autoQueueSocialCandidatesForActivatedDeals: autoQueueMock }));

import { verifyWebsiteDealCandidate } from "./verify-website-candidate";

const BASE_CANDIDATE = {
  dealId: "deal-1",
  dealStatus: "candidate",
  managementSource: "automated" as const,
  dealStartsAt: "2026-01-01T00:00:00Z",
  dealCurrentPrice: 599,
  previousObservedPrice: 899,
  listingId: "listing-1",
  listingIsActive: true,
  listingExternalProductId: "SKU-1",
  listingProductUrl: "https://www.example.com/product/widget",
  listingCurrency: "MYR",
  rating: 4.5,
  reviewCount: 100,
  marketplaceId: "marketplace-1",
  marketplaceSlug: "example-retailer",
  marketplaceName: "Example Retailer",
  sourceType: "web-crawl",
  sourceIsActive: true,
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
      referencePrice: overrides.referencePrice ?? 999,
      currency: overrides.currency ?? "MYR",
      priceReason: "ok",
    },
    reasons: [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  repositoryMocks.loadWebsiteCandidateForVerification.mockResolvedValue(BASE_CANDIDATE);
  checkWebCrawlSourceReadinessMock.mockReturnValue(READY_CONFIG);
  autoQueueMock.mockResolvedValue(undefined);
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

describe("verifyWebsiteDealCandidate — verification outcomes", () => {
  it("verifies and promotes when the same product, same price, and it still qualifies against the observed previous price", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 599 }));
    repositoryMocks.promoteVerifiedCandidateToActive.mockResolvedValue({
      dealId: "deal-1",
      score: 70,
      discountPercent: 33,
      savingsAmount: 300,
      currentPrice: 599,
      referencePrice: 899,
    });

    const result = await verifyWebsiteDealCandidate("deal-1");

    expect(result).toEqual({
      status: "ok",
      result: {
        outcome: "verified",
        reason: "Price re-confirmed; deal activated",
        facts: { previousObservedPrice: 899, candidatePrice: 599, refetchedPrice: 599, productConfirmed: true, identityMatched: true },
        promoted: true,
      },
    });
    expect(repositoryMocks.promoteVerifiedCandidateToActive).toHaveBeenCalledWith("deal-1");
    expect(autoQueueMock).toHaveBeenCalledTimes(1);
  });

  it("fails on a product identity mismatch, without touching promotion or social", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ externalProductId: "SKU-DIFFERENT", currentPrice: 599 }));

    const result = await verifyWebsiteDealCandidate("deal-1");

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("failed");
    expect(result.result.reason).toBe("Product identity mismatch");
    expect(result.result.facts.identityMatched).toBe(false);
    expect(repositoryMocks.promoteVerifiedCandidateToActive).not.toHaveBeenCalled();
    expect(autoQueueMock).not.toHaveBeenCalled();
  });

  it("fails (and expires the candidate) when the price recovered and no longer qualifies", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 899 })); // back to the previously observed price — 0% drop
    repositoryMocks.expireDeal.mockResolvedValue(undefined);

    const result = await verifyWebsiteDealCandidate("deal-1");

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("failed");
    expect(result.result.reason).toBe("Price recovered — no longer qualifies");
    expect(result.result.promoted).toBe(false);
    expect(repositoryMocks.expireDeal).toHaveBeenCalledWith(
      expect.objectContaining({ id: "deal-1", managementSource: "automated" })
    );
    expect(repositoryMocks.promoteVerifiedCandidateToActive).not.toHaveBeenCalled();
    expect(autoQueueMock).not.toHaveBeenCalled();
  });

  it("does not activate the stale candidate when the price dropped even further — refreshes through the existing ingestion path instead", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 499 })); // lower than the candidate's own 599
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
    evaluateDealsMock.mockResolvedValue({ evaluated: 1, qualifying: 1, activated: 0, candidates: 1, expired: 0, unchanged: 0, errors: [] });

    const result = await verifyWebsiteDealCandidate("deal-1");

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("failed");
    expect(result.result.reason).toBe("Price changed, candidate refreshed");
    expect(result.result.promoted).toBe(false);
    expect(repositoryMocks.promoteVerifiedCandidateToActive).not.toHaveBeenCalled();
    expect(autoQueueMock).not.toHaveBeenCalled();
    expect(persistListingMock).toHaveBeenCalledTimes(1);
    expect(insertPriceHistoryMock).toHaveBeenCalledWith("listing-1", 499, undefined);
    expect(evaluateDealsMock).toHaveBeenCalledTimes(1);
    expect(repositoryMocks.expireDeal).not.toHaveBeenCalled();
  });

  it("is inconclusive on a fetch failure (generic network error), and never writes anything", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: false, reason: "network_error" });

    const result = await verifyWebsiteDealCandidate("deal-1");

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("inconclusive");
    expect(repositoryMocks.promoteVerifiedCandidateToActive).not.toHaveBeenCalled();
    expect(repositoryMocks.expireDeal).not.toHaveBeenCalled();
    expect(persistListingMock).not.toHaveBeenCalled();
  });

  it("is inconclusive when the retailer responds 403/429 (surfaced as an http_error reason)", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: false, reason: "http_error", httpStatus: 429 });

    const result = await verifyWebsiteDealCandidate("deal-1");

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("inconclusive");
  });

  it("is inconclusive when the page can no longer be re-confirmed as a product (extraction failure)", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ confirmedProduct: false }));

    const result = await verifyWebsiteDealCandidate("deal-1");

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("inconclusive");
    expect(result.result.facts.productConfirmed).toBe(false);
  });

  it("is inconclusive when no current price is observable (e.g. out of stock with no price)", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ priceObservable: false, currentPrice: null }));

    const result = await verifyWebsiteDealCandidate("deal-1");

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("inconclusive");
    expect(repositoryMocks.promoteVerifiedCandidateToActive).not.toHaveBeenCalled();
  });
});

describe("verifyWebsiteDealCandidate — price integrity (task item 4/14)", () => {
  it("never uses the retailer's re-fetched referencePrice/RRP as the comparison basis — only Cheapskit's own previously observed price", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    // The retailer's page now claims a wildly inflated "was" price via referencePrice — this must have zero effect.
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 599, referencePrice: 5000 }));
    repositoryMocks.promoteVerifiedCandidateToActive.mockResolvedValue({
      dealId: "deal-1",
      score: 70,
      discountPercent: 33,
      savingsAmount: 300,
      currentPrice: 599,
      referencePrice: 899,
    });

    const result = await verifyWebsiteDealCandidate("deal-1");

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    // Verified because 599 < Cheapskit's own observed 899 — not because of the fabricated 5000 RRP.
    expect(result.result.outcome).toBe("verified");
    expect(result.result.facts.previousObservedPrice).toBe(899);
  });

  it("rejects with a currency mismatch rather than comparing numbers across currencies", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 599, currency: "SGD" }));

    const result = await verifyWebsiteDealCandidate("deal-1");

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("failed");
    expect(result.result.reason).toBe("Currency mismatch between the re-fetch and the stored listing");
    expect(repositoryMocks.promoteVerifiedCandidateToActive).not.toHaveBeenCalled();
  });
});

describe("verifyWebsiteDealCandidate — promotion race safety (task item 8)", () => {
  it("reports promoted: false without a thrown error when the conditional promotion loses the race (already changed)", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, url: BASE_CANDIDATE.listingProductUrl, contentType: "text/html", text: "<html></html>" });
    extractProductFromHtmlMock.mockReturnValue(extraction({ currentPrice: 599 }));
    repositoryMocks.promoteVerifiedCandidateToActive.mockResolvedValue(null);

    const result = await verifyWebsiteDealCandidate("deal-1");

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.result.outcome).toBe("verified");
    expect(result.result.promoted).toBe(false);
    expect(autoQueueMock).not.toHaveBeenCalled();
  });
});
