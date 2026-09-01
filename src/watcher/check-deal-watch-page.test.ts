import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  safeFetchTextMock,
  extractDealPageProductSignalsMock,
  assessDealWatchTargetMock,
  findPriceChangedUrlsMock,
  loadWatchSnapshotMock,
  saveWatchSnapshotMock,
  loadKnownProductUrlsMock,
  loadProductUrlsDiscoveredFromMock,
  registerNewProductLinksMock,
  markDiscoveredPageNotWatchableMock,
  loadKnownDiscountPercentsMock,
  saveKnownDiscountPercentsMock,
  markWatchPageCheckFailedMock,
} = vi.hoisted(() => ({
  safeFetchTextMock: vi.fn(),
  extractDealPageProductSignalsMock: vi.fn(),
  assessDealWatchTargetMock: vi.fn(),
  findPriceChangedUrlsMock: vi.fn(),
  loadWatchSnapshotMock: vi.fn(),
  saveWatchSnapshotMock: vi.fn(),
  loadKnownProductUrlsMock: vi.fn(),
  loadProductUrlsDiscoveredFromMock: vi.fn(),
  registerNewProductLinksMock: vi.fn(),
  markDiscoveredPageNotWatchableMock: vi.fn(),
  loadKnownDiscountPercentsMock: vi.fn(),
  saveKnownDiscountPercentsMock: vi.fn(),
  markWatchPageCheckFailedMock: vi.fn(),
}));

vi.mock("@/ingestion/adapters/web-crawl/discovery/fetch", () => ({ safeFetchText: safeFetchTextMock }));
vi.mock("./product-card-extractor", () => ({ extractDealPageProductSignals: extractDealPageProductSignalsMock }));
vi.mock("./assess-watch-target", () => ({ assessDealWatchTarget: assessDealWatchTargetMock }));
vi.mock("./determine-inspection-targets", () => ({ findPriceChangedUrls: findPriceChangedUrlsMock }));
vi.mock("./watch-page-repository", () => ({
  loadWatchSnapshot: loadWatchSnapshotMock,
  saveWatchSnapshot: saveWatchSnapshotMock,
  loadKnownProductUrls: loadKnownProductUrlsMock,
  loadProductUrlsDiscoveredFrom: loadProductUrlsDiscoveredFromMock,
  registerNewProductLinks: registerNewProductLinksMock,
  markDiscoveredPageNotWatchable: markDiscoveredPageNotWatchableMock,
  loadKnownDiscountPercents: loadKnownDiscountPercentsMock,
  saveKnownDiscountPercents: saveKnownDiscountPercentsMock,
  markWatchPageCheckFailed: markWatchPageCheckFailedMock,
}));

import { checkDealWatchPage } from "./check-deal-watch-page";
import { computeProductStateFingerprint } from "./fingerprint";
import type { DealWatchRetailerContext, WatchProductSignal, WatchTarget } from "./types";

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

function signal(overrides: Partial<WatchProductSignal> = {}): WatchProductSignal {
  return {
    url: "https://www.example.com/product/samsung-tv",
    title: "Samsung TV",
    currentPrice: 1999,
    referencePrice: null,
    availability: "in_stock",
    discountPercent: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  registerNewProductLinksMock.mockResolvedValue({ inserted: 0, updated: 0 });
  loadKnownProductUrlsMock.mockResolvedValue(new Set());
  loadProductUrlsDiscoveredFromMock.mockResolvedValue(new Set());
  findPriceChangedUrlsMock.mockResolvedValue([]);
  loadKnownDiscountPercentsMock.mockResolvedValue(new Map());
  saveKnownDiscountPercentsMock.mockResolvedValue(undefined);
  assessDealWatchTargetMock.mockReturnValue({ watchable: true, reason: "ok" });
  safeFetchTextMock.mockResolvedValue({ ok: true, text: "<html></html>", url: TARGET.normalizedUrl });
});

describe("checkDealWatchPage — not_watchable (task item 2/3)", () => {
  it("flips the page to not_watchable and never touches the fingerprint snapshot", async () => {
    extractDealPageProductSignalsMock.mockReturnValue({ signals: [], productLinkCount: 0, structuredProductCount: 0 });
    assessDealWatchTargetMock.mockReturnValue({ watchable: false, reason: "URL reads as an informational page" });

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result).toEqual({
      status: "not_watchable",
      watchUrl: TARGET.normalizedUrl,
      reason: "URL reads as an informational page",
    });
    expect(markDiscoveredPageNotWatchableMock).toHaveBeenCalledWith("page-1", "URL reads as an informational page");
    expect(loadWatchSnapshotMock).not.toHaveBeenCalled();
    expect(saveWatchSnapshotMock).not.toHaveBeenCalled();
  });
});

describe("checkDealWatchPage — baseline (task item 5/9)", () => {
  it("a page with no prior snapshot establishes a baseline, never a 'changed' delta", async () => {
    const signals = [signal({ url: "https://www.example.com/product/a" }), signal({ url: "https://www.example.com/product/b" })];
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 2, structuredProductCount: 2 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: null });

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result).toEqual({ status: "baseline", watchUrl: TARGET.normalizedUrl, productsSeen: 2 });
    expect(loadKnownProductUrlsMock).not.toHaveBeenCalled();
    expect(findPriceChangedUrlsMock).not.toHaveBeenCalled();
    expect(loadKnownDiscountPercentsMock).not.toHaveBeenCalled();
  });

  it("registers every found signal URL as the baseline", async () => {
    const signals = [signal({ url: "https://www.example.com/product/a" })];
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 1 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: null });

    await checkDealWatchPage(CONTEXT, TARGET);

    expect(registerNewProductLinksMock).toHaveBeenCalledWith("source-1", "www.example.com", TARGET.normalizedUrl, [
      "https://www.example.com/product/a",
    ]);
  });

  it("write-throughs the starting discountPercent for every signal that has one", async () => {
    const signals = [
      signal({ url: "https://www.example.com/product/a", discountPercent: 17 }),
      signal({ url: "https://www.example.com/product/b", discountPercent: null }),
    ];
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 2, structuredProductCount: 2 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: null });

    await checkDealWatchPage(CONTEXT, TARGET);

    expect(saveKnownDiscountPercentsMock).toHaveBeenCalledWith("source-1", [
      { url: "https://www.example.com/product/a", discountPercent: 17 },
    ]);
  });

  it("re-baselines a stored V2 (pre-discount) fingerprint instead of treating it as a real change (task item 6)", async () => {
    const signals = [signal()];
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 1 });
    // An old, pre-V3 fingerprint (no discountPercent folded in) — must never be compared against directly.
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: "v2:1a2b3c4d" } });

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result.status).toBe("baseline");
    const savedFingerprint = saveWatchSnapshotMock.mock.calls[0][1].fingerprint as string;
    expect(savedFingerprint.startsWith("v3:")).toBe(true);
  });

  it("re-baselines a bare, unversioned V1-style fingerprint the same way", async () => {
    const signals = [signal()];
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 1 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: "1a2b3c4d" } });

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result.status).toBe("baseline");
  });
});

describe("checkDealWatchPage — unchanged (task item 3)", () => {
  it("does not diff/inspect anything when the v3 fingerprint matches", async () => {
    const signals = [signal()];
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 1 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: computeProductStateFingerprint(signals) } });

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result).toEqual({ status: "unchanged", watchUrl: TARGET.normalizedUrl, productsSeen: 1 });
    expect(loadKnownProductUrlsMock).not.toHaveBeenCalled();
    expect(findPriceChangedUrlsMock).not.toHaveBeenCalled();
    expect(registerNewProductLinksMock).not.toHaveBeenCalled();
    expect(loadKnownDiscountPercentsMock).not.toHaveBeenCalled();
    expect(saveKnownDiscountPercentsMock).not.toHaveBeenCalled();
  });

  it("same URL, same price -> unchanged even though referencePrice/availability differ in object identity but not value", async () => {
    const signals = [signal({ currentPrice: 1999 })];
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 1 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: computeProductStateFingerprint(signals) } });

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result.status).toBe("unchanged");
  });

  it("same URL, same discountPercent (both null, Senheng's real card shape) -> unchanged", async () => {
    const signals = [signal({ currentPrice: null, referencePrice: null, discountPercent: 17 })];
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 0 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: computeProductStateFingerprint(signals) } });

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result.status).toBe("unchanged");
  });
});

describe("checkDealWatchPage — changed: same URL, price event (task item 8's core scenario)", () => {
  it("a same-URL price drop is reported as a priceChangedUrl once the URL is already known", async () => {
    const priorSignals = [signal({ url: "https://www.example.com/product/samsung-tv", currentPrice: 1999 })];
    const currentSignals = [signal({ url: "https://www.example.com/product/samsung-tv", currentPrice: 1499 })];
    extractDealPageProductSignalsMock.mockReturnValue({ signals: currentSignals, productLinkCount: 1, structuredProductCount: 1 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: computeProductStateFingerprint(priorSignals) } });
    loadKnownProductUrlsMock.mockResolvedValue(new Set(["https://www.example.com/product/samsung-tv"]));
    findPriceChangedUrlsMock.mockResolvedValue(["https://www.example.com/product/samsung-tv"]);

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result).toEqual({
      status: "changed",
      watchUrl: TARGET.normalizedUrl,
      productsSeen: 1,
      newUrls: [],
      priceChangedUrls: ["https://www.example.com/product/samsung-tv"],
      discountChangedUrls: [],
      removedUrls: [],
    });
    expect(findPriceChangedUrlsMock).toHaveBeenCalledWith(currentSignals, []);
  });
});

describe("checkDealWatchPage — changed: same URL, DISCOUNT event (v3's own core scenario — price-hidden deal hubs)", () => {
  it("same URL, -17% -> -28% is reported as a discountChangedUrl and triggers detail-page inspection eligibility", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    const priorSignals = [signal({ url, currentPrice: null, referencePrice: null, discountPercent: 17 })];
    const currentSignals = [signal({ url, currentPrice: null, referencePrice: null, discountPercent: 28 })];
    extractDealPageProductSignalsMock.mockReturnValue({ signals: currentSignals, productLinkCount: 1, structuredProductCount: 0 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: computeProductStateFingerprint(priorSignals) } });
    loadKnownProductUrlsMock.mockResolvedValue(new Set([url]));
    loadKnownDiscountPercentsMock.mockResolvedValue(new Map([[url, 17]]));

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result.status).toBe("changed");
    if (result.status !== "changed") return;
    expect(result.discountChangedUrls).toEqual([url]);
    expect(loadKnownDiscountPercentsMock).toHaveBeenCalledWith("source-1", [url]);
  });

  it("same URL, same discountPercent (17 -> 17) but SOMETHING else changed the fingerprint -> not reported as a discount change", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    const signals = [signal({ url, currentPrice: null, referencePrice: null, discountPercent: 17, availability: "out_of_stock" })];
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 0 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: "v3:stale-because-availability-changed" } });
    loadKnownProductUrlsMock.mockResolvedValue(new Set([url]));
    loadKnownDiscountPercentsMock.mockResolvedValue(new Map([[url, 17]]));

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result.status).toBe("changed");
    if (result.status !== "changed") return;
    expect(result.discountChangedUrls).toEqual([]);
  });

  it("a discountPercent with no PRIOR observed value is not reported as a change (never guessed)", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    const signals = [signal({ url, currentPrice: null, referencePrice: null, discountPercent: 17 })];
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 0 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: "v3:stale" } });
    loadKnownProductUrlsMock.mockResolvedValue(new Set([url]));
    loadKnownDiscountPercentsMock.mockResolvedValue(new Map()); // never observed before

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result.status).toBe("changed");
    if (result.status !== "changed") return;
    expect(result.discountChangedUrls).toEqual([]);
  });

  it("a NEW url's discount is never double-reported in discountChangedUrls (already covered by newUrls, 7A)", async () => {
    const url = "https://www.example.com/product/brand-new";
    const signals = [signal({ url, currentPrice: null, referencePrice: null, discountPercent: 40 })];
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 0 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: "v3:stale" } });
    loadKnownProductUrlsMock.mockResolvedValue(new Set()); // not known anywhere -> newUrls

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result.status).toBe("changed");
    if (result.status !== "changed") return;
    expect(result.newUrls).toEqual([url]);
    expect(result.discountChangedUrls).toEqual([]);
    expect(loadKnownDiscountPercentsMock).not.toHaveBeenCalled();
  });

  it("write-throughs the NEW discountPercent for every current signal, for the NEXT check's comparison", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    const priorSignals = [signal({ url, currentPrice: null, referencePrice: null, discountPercent: 17 })];
    const currentSignals = [signal({ url, currentPrice: null, referencePrice: null, discountPercent: 28 })];
    extractDealPageProductSignalsMock.mockReturnValue({ signals: currentSignals, productLinkCount: 1, structuredProductCount: 0 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: computeProductStateFingerprint(priorSignals) } });
    loadKnownProductUrlsMock.mockResolvedValue(new Set([url]));
    loadKnownDiscountPercentsMock.mockResolvedValue(new Map([[url, 17]]));

    await checkDealWatchPage(CONTEXT, TARGET);

    expect(saveKnownDiscountPercentsMock).toHaveBeenCalledWith("source-1", [{ url, discountPercent: 28 }]);
  });
});

describe("checkDealWatchPage — changed: new/removed products", () => {
  it("a URL not known anywhere for the source is reported as new, and gets registered", async () => {
    const signals = [signal({ url: "https://www.example.com/product/new-item" })];
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 1 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: "v3:stale" } });
    loadKnownProductUrlsMock.mockResolvedValue(new Set());

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result.status).toBe("changed");
    if (result.status !== "changed") return;
    expect(result.newUrls).toEqual(["https://www.example.com/product/new-item"]);
    expect(registerNewProductLinksMock).toHaveBeenCalledWith("source-1", "www.example.com", TARGET.normalizedUrl, [
      "https://www.example.com/product/new-item",
    ]);
  });

  it("a product previously discovered from this hub but no longer present is reported as removed, without deleting anything", async () => {
    const signals = [signal({ url: "https://www.example.com/product/still-here" })];
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 1 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: "v3:stale" } });
    loadKnownProductUrlsMock.mockResolvedValue(new Set(["https://www.example.com/product/still-here"]));
    loadProductUrlsDiscoveredFromMock.mockResolvedValue(
      new Set(["https://www.example.com/product/still-here", "https://www.example.com/product/gone-now"])
    );

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result.status).toBe("changed");
    if (result.status !== "changed") return;
    expect(result.removedUrls).toEqual(["https://www.example.com/product/gone-now"]);
  });

  it("irrelevant page change (fingerprint changed, but every signal is already known with an unchanged price/discount) results in zero new/priceChanged/discountChanged URLs", async () => {
    const signals = [signal({ url: "https://www.example.com/product/a" })];
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 1 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: "v3:stale-because-something-cosmetic-changed" } });
    loadKnownProductUrlsMock.mockResolvedValue(new Set(["https://www.example.com/product/a"]));
    findPriceChangedUrlsMock.mockResolvedValue([]);

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result).toMatchObject({ status: "changed", newUrls: [], priceChangedUrls: [], discountChangedUrls: [] });
  });
});

describe("checkDealWatchPage — failure isolation", () => {
  it("a fetch failure returns a typed error and never touches the snapshot", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: false, reason: "timeout" });

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result).toEqual({ status: "error", watchUrl: TARGET.normalizedUrl, reason: "timeout" });
    expect(loadWatchSnapshotMock).not.toHaveBeenCalled();
    expect(saveWatchSnapshotMock).not.toHaveBeenCalled();
  });

  it("a snapshot-lookup failure returns an error and never proceeds", async () => {
    extractDealPageProductSignalsMock.mockReturnValue({ signals: [signal()], productLinkCount: 1, structuredProductCount: 1 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "error" });

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result).toEqual({ status: "error", watchUrl: TARGET.normalizedUrl, reason: "snapshot_lookup_failed" });
    expect(saveWatchSnapshotMock).not.toHaveBeenCalled();
  });

  it("never throws, even on an unexpected internal error", async () => {
    safeFetchTextMock.mockRejectedValue(new Error("boom"));

    await expect(checkDealWatchPage(CONTEXT, TARGET)).resolves.toEqual({
      status: "error",
      watchUrl: TARGET.normalizedUrl,
      reason: "unexpected_error",
    });
  });
});

describe("checkDealWatchPage — backoff: last_checked_at still advances on every error path (Step 0 Part 17)", () => {
  it("advances last_checked_at (via markWatchPageCheckFailed, never saveWatchSnapshot) on a fetch failure", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: false, reason: "timeout" });

    await checkDealWatchPage(CONTEXT, TARGET);

    expect(markWatchPageCheckFailedMock).toHaveBeenCalledWith("page-1");
    expect(saveWatchSnapshotMock).not.toHaveBeenCalled();
  });

  it("advances last_checked_at on a snapshot-lookup failure, without writing a fingerprint", async () => {
    extractDealPageProductSignalsMock.mockReturnValue({ signals: [signal()], productLinkCount: 1, structuredProductCount: 1 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "error" });

    await checkDealWatchPage(CONTEXT, TARGET);

    expect(markWatchPageCheckFailedMock).toHaveBeenCalledWith("page-1");
    expect(saveWatchSnapshotMock).not.toHaveBeenCalled();
  });

  it("advances last_checked_at even on an unexpected internal error", async () => {
    safeFetchTextMock.mockRejectedValue(new Error("boom"));

    await checkDealWatchPage(CONTEXT, TARGET);

    expect(markWatchPageCheckFailedMock).toHaveBeenCalledWith("page-1");
  });

  it("does NOT call markWatchPageCheckFailed on a successful check (unchanged/changed/baseline already advance via saveWatchSnapshot)", async () => {
    const signals = [signal()];
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 1 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: computeProductStateFingerprint(signals) } });

    await checkDealWatchPage(CONTEXT, TARGET);

    expect(markWatchPageCheckFailedMock).not.toHaveBeenCalled();
  });

  it("does NOT call markWatchPageCheckFailed on not_watchable (that has its own dedicated write)", async () => {
    extractDealPageProductSignalsMock.mockReturnValue({ signals: [], productLinkCount: 0, structuredProductCount: 0 });
    assessDealWatchTargetMock.mockReturnValue({ watchable: false, reason: "informational page" });

    await checkDealWatchPage(CONTEXT, TARGET);

    expect(markWatchPageCheckFailedMock).not.toHaveBeenCalled();
  });
});
