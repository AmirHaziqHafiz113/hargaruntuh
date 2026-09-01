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

  it("re-baselines a stored V1 (unversioned) fingerprint instead of treating it as a real change (task item 6)", async () => {
    const signals = [signal()];
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 1 });
    // An old, pre-V2 fingerprint — a bare hex hash, no "v2:" prefix.
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: "1a2b3c4d" } });

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result.status).toBe("baseline");
    const savedFingerprint = saveWatchSnapshotMock.mock.calls[0][1].fingerprint as string;
    expect(savedFingerprint.startsWith("v2:")).toBe(true);
  });
});

describe("checkDealWatchPage — unchanged (task item 3)", () => {
  it("does not diff/inspect anything when the v2 fingerprint matches", async () => {
    const signals = [signal()];
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 1 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: computeProductStateFingerprint(signals) } });

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result).toEqual({ status: "unchanged", watchUrl: TARGET.normalizedUrl, productsSeen: 1 });
    expect(loadKnownProductUrlsMock).not.toHaveBeenCalled();
    expect(findPriceChangedUrlsMock).not.toHaveBeenCalled();
    expect(registerNewProductLinksMock).not.toHaveBeenCalled();
  });

  it("same URL, same price -> unchanged even though referencePrice/availability differ in object identity but not value", async () => {
    const signals = [signal({ currentPrice: 1999 })];
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 1 });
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
      removedUrls: [],
    });
    expect(findPriceChangedUrlsMock).toHaveBeenCalledWith(currentSignals, []);
  });
});

describe("checkDealWatchPage — changed: new/removed products", () => {
  it("a URL not known anywhere for the source is reported as new, and gets registered", async () => {
    const signals = [signal({ url: "https://www.example.com/product/new-item" })];
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 1 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: "v2:stale" } });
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
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: "v2:stale" } });
    loadKnownProductUrlsMock.mockResolvedValue(new Set(["https://www.example.com/product/still-here"]));
    loadProductUrlsDiscoveredFromMock.mockResolvedValue(
      new Set(["https://www.example.com/product/still-here", "https://www.example.com/product/gone-now"])
    );

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result.status).toBe("changed");
    if (result.status !== "changed") return;
    expect(result.removedUrls).toEqual(["https://www.example.com/product/gone-now"]);
  });

  it("irrelevant page change (fingerprint changed, but every signal is already known with an unchanged price) results in zero new/priceChanged URLs", async () => {
    const signals = [signal({ url: "https://www.example.com/product/a" })];
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 1 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: "v2:stale-because-something-cosmetic-changed" } });
    loadKnownProductUrlsMock.mockResolvedValue(new Set(["https://www.example.com/product/a"]));
    findPriceChangedUrlsMock.mockResolvedValue([]);

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result).toMatchObject({ status: "changed", newUrls: [], priceChangedUrls: [] });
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
