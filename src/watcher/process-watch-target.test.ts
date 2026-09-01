import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  checkDealWatchPageMock,
  inspectCandidateProductPageMock,
  loadDealHubProductRecheckCandidatesMock,
  createVerifiedWebsiteDealCandidateMock,
  expireNonQualifyingWebsiteDealMock,
  loadKnownListingPricesMock,
} = vi.hoisted(() => ({
  checkDealWatchPageMock: vi.fn(),
  inspectCandidateProductPageMock: vi.fn(),
  loadDealHubProductRecheckCandidatesMock: vi.fn(),
  createVerifiedWebsiteDealCandidateMock: vi.fn(),
  expireNonQualifyingWebsiteDealMock: vi.fn(),
  loadKnownListingPricesMock: vi.fn(),
}));

vi.mock("./check-deal-watch-page", () => ({ checkDealWatchPage: checkDealWatchPageMock }));
vi.mock("./inspect-candidate", () => ({ inspectCandidateProductPage: inspectCandidateProductPageMock }));
vi.mock("./periodic-recheck-repository", () => ({ loadDealHubProductRecheckCandidates: loadDealHubProductRecheckCandidatesMock }));
vi.mock("@/deals/website-candidate", () => ({
  createVerifiedWebsiteDealCandidate: createVerifiedWebsiteDealCandidateMock,
  expireNonQualifyingWebsiteDeal: expireNonQualifyingWebsiteDealMock,
}));
vi.mock("./known-listing-prices", () => ({ loadKnownListingPrices: loadKnownListingPricesMock }));

import { processOneWatchTarget } from "./process-watch-target";
import type { DealVerifier } from "@/ai/deal-verifier/types";
import type { DealWatchRetailerContext, WatchProductCandidate, WatchTarget } from "./types";

const CONTEXT: DealWatchRetailerContext = {
  dataSourceId: "source-1",
  sourceSlug: "senheng-my",
  hostname: "www.example.com",
  marketplaceSlug: "senheng",
  merchantName: "Senheng",
  externalMerchantId: "senheng",
  retailerName: "Senheng",
};

const TARGET: WatchTarget = {
  discoveredPageId: "page-1",
  url: "https://www.example.com/hot-deals",
  normalizedUrl: "https://www.example.com/hot-deals",
};

const WATCH_URL = TARGET.normalizedUrl;

function candidate(overrides: Partial<WatchProductCandidate> = {}): WatchProductCandidate {
  return {
    externalProductId: "sku-1",
    title: "Samsung TV",
    productUrl: "https://www.example.com/product/samsung-tv",
    currentPrice: 1499,
    referencePrice: 1999,
    currency: "MYR",
    availability: "in_stock",
    imageUrl: null,
    brand: null,
    provenanceWatchUrl: WATCH_URL,
    listing: {
      marketplaceSlug: "senheng",
      externalProductId: "sku-1",
      externalMerchantId: "senheng",
      title: "Samsung TV",
      merchantName: "Senheng",
      currentPrice: 1499,
      currency: "MYR",
      productUrl: "https://www.example.com/product/samsung-tv",
    },
    ...overrides,
  };
}

function recheckCandidate(url: string, overrides: Partial<{ discountPercent: number | null; hasPriorityDealStatus: boolean; lastObservedAt: string | null }> = {}) {
  return { url, discountPercent: null, hasPriorityDealStatus: false, lastObservedAt: null, ...overrides };
}

const FAKE_VERIFIER = { verify: vi.fn() } as unknown as DealVerifier;

beforeEach(() => {
  vi.clearAllMocks();
  loadDealHubProductRecheckCandidatesMock.mockResolvedValue([]);
  inspectCandidateProductPageMock.mockResolvedValue(candidate());
  loadKnownListingPricesMock.mockResolvedValue(new Map());
  createVerifiedWebsiteDealCandidateMock.mockResolvedValue({ status: "candidate_upserted", dealId: "deal-1", eventType: "NEW_DEAL" });
  expireNonQualifyingWebsiteDealMock.mockResolvedValue("no_deal");
});

describe("processOneWatchTarget — baseline/not_watchable: no further work at all", () => {
  it("does nothing further for a baseline check — no delta inspection, no periodic recheck", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "baseline", watchUrl: WATCH_URL, productsSeen: 5 });

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.candidatesInspected).toBe(0);
    expect(result.periodicRechecks).toBe(0);
    expect(inspectCandidateProductPageMock).not.toHaveBeenCalled();
    expect(loadDealHubProductRecheckCandidatesMock).not.toHaveBeenCalled();
  });

  it("does nothing further for a not_watchable check", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "not_watchable", watchUrl: WATCH_URL, reason: "informational page" });

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.candidatesInspected).toBe(0);
    expect(inspectCandidateProductPageMock).not.toHaveBeenCalled();
    expect(loadDealHubProductRecheckCandidatesMock).not.toHaveBeenCalled();
  });

  it("does nothing further on a fetch/unexpected error", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "error", watchUrl: WATCH_URL, reason: "timeout" });

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.candidatesInspected).toBe(0);
    expect(inspectCandidateProductPageMock).not.toHaveBeenCalled();
    expect(loadDealHubProductRecheckCandidatesMock).not.toHaveBeenCalled();
  });
});

describe("processOneWatchTarget — discount change triggers detail-page inspection (task item 2/7)", () => {
  it("a discountChangedUrl (7C) is inspected exactly like a newUrl/priceChangedUrl", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: [],
      priceChangedUrls: [],
      discountChangedUrls: [url],
      removedUrls: [],
    });

    await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(inspectCandidateProductPageMock).toHaveBeenCalledWith(url, CONTEXT, WATCH_URL);
  });

  it("discount alone cannot create a candidate — the DETAIL PAGE's own price is what decides, never the card discount badge", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: [],
      priceChangedUrls: [],
      discountChangedUrls: [url],
      removedUrls: [],
    });
    // The card showed a big discount jump (the TRIGGER), but the detail
    // page's own authoritative extraction finds no real, trustworthy price
    // drop (e.g. current === reference) — deal-filter.ts must reject it,
    // and the AI verifier must never even be called.
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ currentPrice: 1999, referencePrice: 1999 }));

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.candidatesFilteredOut).toBe(1);
    expect(result.dealCandidatesCreated).toBe(0);
    expect(createVerifiedWebsiteDealCandidateMock).not.toHaveBeenCalled();
  });
});

describe("processOneWatchTarget — deterministic expiry on a filter-failing GENUINE observation (Step 1 Part 21/23)", () => {
  it("calls expireNonQualifyingWebsiteDeal (never the AI verifier) when a filter-failing candidate is inspected", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: [url],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    // Price recovered to match the reference — no real discount any more.
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ currentPrice: 1999, referencePrice: 1999 }));
    expireNonQualifyingWebsiteDealMock.mockResolvedValue("expired");

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(expireNonQualifyingWebsiteDealMock).toHaveBeenCalledWith(url);
    expect(result.dealsExpired).toBe(1);
    expect(createVerifiedWebsiteDealCandidateMock).not.toHaveBeenCalled();
  });

  it("tallies 0 dealsExpired when the filtered-out product never had a deal at all (the common case)", async () => {
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/samsung-tv"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ currentPrice: 1999, referencePrice: 1999 }));
    expireNonQualifyingWebsiteDealMock.mockResolvedValue("no_deal");

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.dealsExpired).toBe(0);
  });

  it("never calls expireNonQualifyingWebsiteDeal for a null candidate (fetch failure — Part 6/21's 'do NOT expire on a temporary failure')", async () => {
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/samsung-tv"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    inspectCandidateProductPageMock.mockResolvedValue(null);

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(expireNonQualifyingWebsiteDealMock).not.toHaveBeenCalled();
    expect(result.dealsExpired).toBe(0);
  });
});

describe("processOneWatchTarget — AI verifier gate (Step 1 Part 6/8)", () => {
  it("calls createVerifiedWebsiteDealCandidate for a filter-passing candidate, with Path B evidenceType and Cheapskit's own previous price", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: [url],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    loadKnownListingPricesMock.mockResolvedValue(new Map([[url, 1799]]));

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(createVerifiedWebsiteDealCandidateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        provenanceWatchUrl: WATCH_URL,
        previousObservedPrice: 1799,
        verifier: FAKE_VERIFIER,
      })
    );
    expect(result.dealCandidatesCreated).toBe(1);
    expect(result.aiVerifierCalls).toBe(1);
    expect(result.aiVerifierVerified).toBe(1);
  });

  it("tallies not_verified (UNCERTAIN/INVALID) without creating a candidate", async () => {
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/samsung-tv"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    createVerifiedWebsiteDealCandidateMock.mockResolvedValue({ status: "not_verified", verdict: "UNCERTAIN", confidence: 40, reason: "weak" });

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.dealCandidatesCreated).toBe(0);
    expect(result.aiVerifierUncertain).toBe(1);
  });

  it("tallies ai_unavailable without creating a candidate or crashing the tick", async () => {
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/samsung-tv"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    createVerifiedWebsiteDealCandidateMock.mockResolvedValue({ status: "ai_unavailable", reason: "timeout" });

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.dealCandidatesCreated).toBe(0);
    expect(result.aiVerifierUnavailable).toBe(1);
  });

  it("never calls the verifier pipeline when the candidate has no ingestible listing", async () => {
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/samsung-tv"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ listing: null }));

    await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(createVerifiedWebsiteDealCandidateMock).not.toHaveBeenCalled();
  });
});

describe("processOneWatchTarget — bounded periodic recheck (task item 4)", () => {
  it("runs on an UNCHANGED check — the exact gap a price-hidden hub's unchanging discount/fingerprint would otherwise hide forever", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: WATCH_URL, productsSeen: 24 });
    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([recheckCandidate("https://www.example.com/product/a")]);

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(loadDealHubProductRecheckCandidatesMock).toHaveBeenCalledWith("source-1", WATCH_URL);
    expect(result.periodicRechecks).toBe(1);
    expect(inspectCandidateProductPageMock).toHaveBeenCalledWith("https://www.example.com/product/a", CONTEXT, WATCH_URL);
  });

  it("is bounded to MAX_DEAL_PRODUCT_RECHECKS_PER_TICK (3) even with many eligible candidates", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: WATCH_URL, productsSeen: 24 });
    loadDealHubProductRecheckCandidatesMock.mockResolvedValue(
      Array.from({ length: 24 }, (_, i) => recheckCandidate(`https://www.example.com/product/${i}`, { discountPercent: i }))
    );

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.periodicRechecks).toBe(3);
    expect(inspectCandidateProductPageMock).toHaveBeenCalledTimes(3);
  });

  it("prioritizes largest discount, then priority deal status (rides the pure selectPeriodicRecheckCandidates ordering)", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: WATCH_URL, productsSeen: 3 });
    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([
      recheckCandidate("https://www.example.com/product/low", { discountPercent: 5 }),
      recheckCandidate("https://www.example.com/product/high", { discountPercent: 40 }),
      recheckCandidate("https://www.example.com/product/priority", { discountPercent: 20, hasPriorityDealStatus: true }),
    ]);

    await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(inspectCandidateProductPageMock).toHaveBeenNthCalledWith(1, "https://www.example.com/product/high", CONTEXT, WATCH_URL);
    expect(inspectCandidateProductPageMock).toHaveBeenNthCalledWith(2, "https://www.example.com/product/priority", CONTEXT, WATCH_URL);
    expect(inspectCandidateProductPageMock).toHaveBeenNthCalledWith(3, "https://www.example.com/product/low", CONTEXT, WATCH_URL);
  });

  it("never double-inspects a url already inspected via an explicit delta this same tick", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: [url],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([recheckCandidate(url, { discountPercent: 90 })]);

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(inspectCandidateProductPageMock).toHaveBeenCalledTimes(1);
    expect(result.periodicRechecks).toBe(0);
  });

  it("does not run on a baseline check", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "baseline", watchUrl: WATCH_URL, productsSeen: 24 });

    await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(loadDealHubProductRecheckCandidatesMock).not.toHaveBeenCalled();
  });
});

describe("processOneWatchTarget — never invokes the batch collector (structural, mirrors architectural-boundaries.test.ts)", () => {
  it("this module's own source has no batch-collector import", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(new URL("./process-watch-target.ts", import.meta.url), "utf8");

    expect(source).not.toMatch(/collectProductPreview|collectProductPageChunk|web-crawl\/collector/);
  });
});
