import { beforeEach, describe, expect, it, vi } from "vitest";

const { checkDealWatchPageMock, inspectCandidateProductPageMock, loadDealHubProductRecheckCandidatesMock } = vi.hoisted(() => ({
  checkDealWatchPageMock: vi.fn(),
  inspectCandidateProductPageMock: vi.fn(),
  loadDealHubProductRecheckCandidatesMock: vi.fn(),
}));

vi.mock("./check-deal-watch-page", () => ({ checkDealWatchPage: checkDealWatchPageMock }));
vi.mock("./inspect-candidate", () => ({ inspectCandidateProductPage: inspectCandidateProductPageMock }));
vi.mock("./periodic-recheck-repository", () => ({ loadDealHubProductRecheckCandidates: loadDealHubProductRecheckCandidatesMock }));

import { createNoOpDealJudge } from "./deal-judge";
import { processOneWatchTarget } from "./process-watch-target";
import type { DealJudge, DealWatchRetailerContext, WatchProductCandidate, WatchTarget } from "./types";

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

let judge: DealJudge;

beforeEach(() => {
  vi.clearAllMocks();
  judge = createNoOpDealJudge();
  loadDealHubProductRecheckCandidatesMock.mockResolvedValue([]);
  inspectCandidateProductPageMock.mockResolvedValue(candidate());
});

describe("processOneWatchTarget — baseline/not_watchable: no further work at all", () => {
  it("does nothing further for a baseline check — no delta inspection, no periodic recheck", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "baseline", watchUrl: WATCH_URL, productsSeen: 5 });

    const result = await processOneWatchTarget(CONTEXT, TARGET, judge);

    expect(result.candidatesInspected).toBe(0);
    expect(result.periodicRechecks).toBe(0);
    expect(inspectCandidateProductPageMock).not.toHaveBeenCalled();
    expect(loadDealHubProductRecheckCandidatesMock).not.toHaveBeenCalled();
  });

  it("does nothing further for a not_watchable check", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "not_watchable", watchUrl: WATCH_URL, reason: "informational page" });

    const result = await processOneWatchTarget(CONTEXT, TARGET, judge);

    expect(result.candidatesInspected).toBe(0);
    expect(inspectCandidateProductPageMock).not.toHaveBeenCalled();
    expect(loadDealHubProductRecheckCandidatesMock).not.toHaveBeenCalled();
  });

  it("does nothing further on a fetch/unexpected error", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "error", watchUrl: WATCH_URL, reason: "timeout" });

    const result = await processOneWatchTarget(CONTEXT, TARGET, judge);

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

    await processOneWatchTarget(CONTEXT, TARGET, judge);

    expect(inspectCandidateProductPageMock).toHaveBeenCalledWith(url, CONTEXT, WATCH_URL);
  });

  it("discount alone cannot create an active deal — the DETAIL PAGE's own price is what decides, never the card discount badge", async () => {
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
    // drop (e.g. current === reference) — deal-filter.ts must reject it.
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ currentPrice: 1999, referencePrice: 1999 }));

    const result = await processOneWatchTarget(CONTEXT, TARGET, judge);

    expect(result.candidatesFilteredOut).toBe(1);
    expect(result.handedOffListings).toEqual([]);
  });
});

describe("processOneWatchTarget — bounded periodic recheck (task item 4)", () => {
  it("runs on an UNCHANGED check — the exact gap a price-hidden hub's unchanging discount/fingerprint would otherwise hide forever", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: WATCH_URL, productsSeen: 24 });
    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([recheckCandidate("https://www.example.com/product/a")]);

    const result = await processOneWatchTarget(CONTEXT, TARGET, judge);

    expect(loadDealHubProductRecheckCandidatesMock).toHaveBeenCalledWith("source-1", WATCH_URL);
    expect(result.periodicRechecks).toBe(1);
    expect(inspectCandidateProductPageMock).toHaveBeenCalledWith("https://www.example.com/product/a", CONTEXT, WATCH_URL);
  });

  it("is bounded to MAX_DEAL_PRODUCT_RECHECKS_PER_TICK (3) even with many eligible candidates", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: WATCH_URL, productsSeen: 24 });
    loadDealHubProductRecheckCandidatesMock.mockResolvedValue(
      Array.from({ length: 24 }, (_, i) => recheckCandidate(`https://www.example.com/product/${i}`, { discountPercent: i }))
    );

    const result = await processOneWatchTarget(CONTEXT, TARGET, judge);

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

    await processOneWatchTarget(CONTEXT, TARGET, judge);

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

    const result = await processOneWatchTarget(CONTEXT, TARGET, judge);

    expect(inspectCandidateProductPageMock).toHaveBeenCalledTimes(1);
    expect(result.periodicRechecks).toBe(0);
  });

  it("does not run on a baseline check", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "baseline", watchUrl: WATCH_URL, productsSeen: 24 });

    await processOneWatchTarget(CONTEXT, TARGET, judge);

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
