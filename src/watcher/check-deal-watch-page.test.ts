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

vi.mock("@/ingestion/adapters/web-crawl/discovery/fetch", () => ({
  safeFetchText: safeFetchTextMock,
  createSingleFetchBudget: (maxRedirects: number) => ({ remaining: maxRedirects + 1 }),
}));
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

describe("checkDealWatchPage — hub-CPU-runaway follow-up: an oversized fetched body is never extracted at all (task item 3/8)", () => {
  it("a fetched body over MAX_WATCH_PAGE_HTML_CHARS returns a safe, retry-eligible error outcome — never throws, never extracts, never writes a snapshot, advances backoff exactly like any other error path", async () => {
    const { MAX_WATCH_PAGE_HTML_CHARS } = await import("./config");

    safeFetchTextMock.mockResolvedValue({ ok: true, text: "x".repeat(MAX_WATCH_PAGE_HTML_CHARS + 1), url: TARGET.normalizedUrl });

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result).toEqual({ status: "error", watchUrl: TARGET.normalizedUrl, reason: "watch_page_too_large" });
    expect(extractDealPageProductSignalsMock).not.toHaveBeenCalled();
    expect(loadWatchSnapshotMock).not.toHaveBeenCalled();
    expect(saveWatchSnapshotMock).not.toHaveBeenCalled();
    // Same retry-eligible backoff every other error path uses — never a
    // permanent "not_watchable" reclassification, never a deal-state write.
    expect(markWatchPageCheckFailedMock).toHaveBeenCalledWith("page-1");
    expect(markDiscoveredPageNotWatchableMock).not.toHaveBeenCalled();
  });

  it("a body exactly AT the bound is still processed normally — the bound rejects only what's strictly OVER it", async () => {
    const { MAX_WATCH_PAGE_HTML_CHARS } = await import("./config");
    const signals = [signal()];

    safeFetchTextMock.mockResolvedValue({ ok: true, text: "x".repeat(MAX_WATCH_PAGE_HTML_CHARS), url: TARGET.normalizedUrl });
    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 1 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: null });

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result.status).toBe("baseline");
    expect(extractDealPageProductSignalsMock).toHaveBeenCalledTimes(1);
  });
});

describe("checkDealWatchPage — hub-CPU-runaway follow-up: bounded phase-timing diagnostics (task item 5)", () => {
  it("logs one concise [watch-page-phase] line with bounded numeric fields on a normal completion — never the HTML itself", async () => {
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const signals = [signal()];

    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 1 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: computeProductStateFingerprint(signals) } });

    await checkDealWatchPage(CONTEXT, TARGET);

    const phaseLine = consoleLogSpy.mock.calls.map((call) => String(call[0])).find((line) => line.startsWith("[watch-page-phase]"));

    expect(phaseLine).toBeDefined();
    expect(phaseLine).toContain(`url=${TARGET.normalizedUrl}`);
    expect(phaseLine).toContain("outcome=unchanged");
    expect(phaseLine).toContain("fetchMs=");
    expect(phaseLine).toContain("signalExtractionMs=");
    expect(phaseLine).toContain("dbMs=");
    expect(phaseLine).toContain("totalMs=");
    // Never the raw HTML/fetched body.
    expect(phaseLine).not.toContain("<html");

    consoleLogSpy.mockRestore();
  });

  it("logs a [watch-page-phase] line for the oversized-page bail-out too, with omitted downstream phases", async () => {
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const consoleWarnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { MAX_WATCH_PAGE_HTML_CHARS } = await import("./config");

    safeFetchTextMock.mockResolvedValue({ ok: true, text: "x".repeat(MAX_WATCH_PAGE_HTML_CHARS + 1), url: TARGET.normalizedUrl });

    await checkDealWatchPage(CONTEXT, TARGET);

    const phaseLine = consoleLogSpy.mock.calls.map((call) => String(call[0])).find((line) => line.startsWith("[watch-page-phase]"));

    expect(phaseLine).toBeDefined();
    expect(phaseLine).toContain("outcome=error");
    expect(phaseLine).toContain("signalExtractionMs=-");

    // Bounded metadata only — url/lengths/reason — never the fetched text.
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      "[watcher] watch page exceeds safe processing bound",
      expect.objectContaining({ url: TARGET.normalizedUrl, contentLength: MAX_WATCH_PAGE_HTML_CHARS + 1, reason: "watch_page_too_large" })
    );
    const warnPayload = consoleWarnSpy.mock.calls[0][1] as Record<string, unknown>;

    expect(JSON.stringify(warnPayload)).not.toContain("x".repeat(100));

    consoleLogSpy.mockRestore();
    consoleWarnSpy.mockRestore();
  });
});

describe("checkDealWatchPage — hub-CPU-runaway follow-up: [watch-page-step] breadcrumbs (task item 3) — locate a mid-function kill that the completion log can never see", () => {
  it("logs fetch_start/fetch_done/extract_start/extract_done/fingerprint_done, in order, with bounded metadata only, never HTML", async () => {
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const signals = [signal()];

    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 1 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: computeProductStateFingerprint(signals) } });

    await checkDealWatchPage(CONTEXT, TARGET);

    const stepLines = consoleLogSpy.mock.calls.map((call) => String(call[0])).filter((line) => line.startsWith("[watch-page-step]"));
    const steps = stepLines.map((line) => line.match(/step=(\S+)/)?.[1]);

    expect(steps).toEqual(["fetch_start", "fetch_done", "extract_start", "extract_done", "fingerprint_done"]);
    expect(stepLines.every((line) => line.includes(`url=${TARGET.normalizedUrl}`))).toBe(true);
    expect(stepLines.some((line) => line.includes("<html"))).toBe(false);
    expect(stepLines.find((line) => line.includes("step=fetch_done"))).toContain("contentLength=");
    expect(stepLines.find((line) => line.includes("step=extract_done"))).toContain("productsSeen=1");

    consoleLogSpy.mockRestore();
  });

  it("per-DB-operation breadcrumb follow-up: logs load_watch_snapshot then save_watch_snapshot start/done pairs (never a coarse db_start/db_done bracket) for an unchanged check", async () => {
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const signals = [signal()];

    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 1 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: computeProductStateFingerprint(signals) } });

    await checkDealWatchPage(CONTEXT, TARGET);

    const dbStepLines = consoleLogSpy.mock.calls.map((call) => String(call[0])).filter((line) => line.startsWith("[watch-db-step]"));
    const dbSteps = dbStepLines.map((line) => line.match(/step=(\S+)/)?.[1]);

    expect(dbSteps).toEqual(["load_watch_snapshot_start", "load_watch_snapshot_done", "save_watch_snapshot_start", "save_watch_snapshot_done"]);
    expect(dbStepLines.every((line) => line.includes(`url=${TARGET.normalizedUrl}`))).toBe(true);
    expect(dbStepLines.find((line) => line.includes("_done"))).toContain("ms=");
    expect(dbStepLines.some((line) => line.includes("<html"))).toBe(false);

    consoleLogSpy.mockRestore();
  });

  it("per-DB-operation breadcrumb follow-up: a 'changed' check with new links logs every real operation name, in order, individually", async () => {
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const signals = [signal({ url: "https://www.example.com/product/new-one" })];

    extractDealPageProductSignalsMock.mockReturnValue({ signals, productLinkCount: 1, structuredProductCount: 1 });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: "v3:00000000" } });
    loadProductUrlsDiscoveredFromMock.mockResolvedValue(new Set());
    loadKnownProductUrlsMock.mockResolvedValue(new Set());
    findPriceChangedUrlsMock.mockResolvedValue([]);

    await checkDealWatchPage(CONTEXT, TARGET);

    const dbSteps = consoleLogSpy.mock.calls
      .map((call) => String(call[0]))
      .filter((line) => line.startsWith("[watch-db-step]"))
      .map((line) => line.match(/step=(\S+)/)?.[1]);

    expect(dbSteps).toEqual([
      "load_watch_snapshot_start",
      "load_watch_snapshot_done",
      "save_watch_snapshot_start",
      "save_watch_snapshot_done",
      "load_product_urls_discovered_from_start",
      "load_product_urls_discovered_from_done",
      "load_known_product_urls_start",
      "load_known_product_urls_done",
      "find_price_changed_urls_start",
      "find_price_changed_urls_done",
      "register_new_product_links_start",
      "register_new_product_links_done",
      "save_known_discount_percents_start",
      "save_known_discount_percents_done",
    ]);

    consoleLogSpy.mockRestore();
  });

  it("only fetch_start appears when the fetch itself fails — proving the LAST breadcrumb pinpoints exactly where execution stopped", async () => {
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    safeFetchTextMock.mockResolvedValue({ ok: false, reason: "timeout" });

    await checkDealWatchPage(CONTEXT, TARGET);

    const steps = consoleLogSpy.mock.calls
      .map((call) => String(call[0]))
      .filter((line) => line.startsWith("[watch-page-step]"))
      .map((line) => line.match(/step=(\S+)/)?.[1]);

    expect(steps).toEqual(["fetch_start"]);

    consoleLogSpy.mockRestore();
  });

  it("stops after fetch_done (never reaching extract_start) when the oversized-page bound rejects the body", async () => {
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const { MAX_WATCH_PAGE_HTML_CHARS } = await import("./config");

    safeFetchTextMock.mockResolvedValue({ ok: true, text: "x".repeat(MAX_WATCH_PAGE_HTML_CHARS + 1), url: TARGET.normalizedUrl });

    await checkDealWatchPage(CONTEXT, TARGET);

    const steps = consoleLogSpy.mock.calls
      .map((call) => String(call[0]))
      .filter((line) => line.startsWith("[watch-page-step]"))
      .map((line) => line.match(/step=(\S+)/)?.[1]);

    expect(steps).toEqual(["fetch_start", "fetch_done"]);
    expect(extractDealPageProductSignalsMock).not.toHaveBeenCalled();

    consoleLogSpy.mockRestore();
  });
});

describe("checkDealWatchPage — hub-CPU-runaway follow-up: production-shape regression (Haier Impian Merdeka Promotion 2026 hub, task item 6)", () => {
  // Uses this test file's own CONTEXT.hostname ("www.example.com") so
  // scope-checking behaves exactly as a real, in-scope hub check would —
  // the "Haier Impian Merdeka Promotion 2026" naming (production's own
  // exact page) is preserved in the path/title/content for realism.
  const MERDEKA_HUB_URL = "https://www.example.com/haier-impian-merdeka-promotion-2026/";

  it("a noisy, real-shaped promotional hub (many product cards, duplicate links, discount badges, many unrelated nav/script/campaign-banner noise) completes checkDealWatchPage() in bounded time with a normal outcome — no runaway regex, no false state writes", async () => {
    // Uses the REAL extraction pipeline (bypassing this file's own mock of
    // ./product-card-extractor) so this test genuinely exercises the bounded
    // regex fixes end to end, not just a mocked pass-through.
    const real = await vi.importActual<typeof import("./product-card-extractor")>("./product-card-extractor");

    extractDealPageProductSignalsMock.mockImplementation(real.extractDealPageProductSignals);

    const productCards = Array.from(
      { length: 40 },
      (_, i) => `<li class="product">
  <a href="/product/haier-appliance-${i}/"><span class="onsale">-${10 + (i % 60)}%</span><img src="/img${i}.jpg"></a>
  <h2><a href="/product/haier-appliance-${i}/">Haier Appliance ${i}</a></h2>
  <span class="price"><del>RM ${(i + 1) * 100}.00</del> <ins>RM ${i * 80}.00</ins></span>
</li>
<li class="product"><a href="/product/haier-appliance-${i}/">Haier Appliance ${i} (also featured)</a></li>`
    ).join("\n");

    const campaignScripts = Array.from(
      { length: 30 },
      (_, i) => `<script>window.__merdeka${i} = { banner: "Impian Merdeka 2026", tier: ${i} };</script>`
    ).join("\n");

    const navNoise = Array.from({ length: 400 }, (_, i) => `<a href="/promo/related-${i}/">Related Merdeka deal ${i}</a>`).join("\n");

    const html = `<!doctype html><html><head>
<title>Haier Impian Merdeka Promotion 2026</title>
${campaignScripts}
</head><body>
<div class="hero-banner">Impian Merdeka 2026 — up to 70% off Haier home appliances!</div>
<ul class="products">
${productCards}
</ul>
${navNoise}
</body></html>`;

    safeFetchTextMock.mockResolvedValue({ ok: true, text: html, url: MERDEKA_HUB_URL });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: null });

    const merdekaTarget = { discoveredPageId: "page-merdeka", url: MERDEKA_HUB_URL, normalizedUrl: MERDEKA_HUB_URL };

    const startedAt = Date.now();
    const result = await checkDealWatchPage(CONTEXT, merdekaTarget);
    const durationMs = Date.now() - startedAt;

    // Generous CI-safe bound — a real regression here would take orders of
    // magnitude longer (seconds to minutes), not milliseconds.
    expect(durationMs).toBeLessThan(3000);
    expect(["baseline", "changed", "unchanged"]).toContain(result.status);
    if (result.status === "baseline") {
      expect(result.productsSeen).toBeGreaterThan(0);
    }
  });
});

describe("checkDealWatchPage — DB-section CPU-runaway follow-up: production-shape regression (unwrap-100-s-coin-cashback-joy hub, 14 products, ~559KB, task item 7)", () => {
  const CASHBACK_HUB_URL = "https://www.example.com/x-mas-promo/unwrap-100-s-coin-cashback-joy/";

  it("exercises the exact DB-adjacent state path end to end: bounded synchronous processing, correct productsSeen, no raw HTML in any persisted payload, no false deal/watch behavior", async () => {
    const real = await vi.importActual<typeof import("./product-card-extractor")>("./product-card-extractor");

    extractDealPageProductSignalsMock.mockImplementation(real.extractDealPageProductSignals);

    const PRODUCT_COUNT = 14;
    const productCards = Array.from(
      { length: PRODUCT_COUNT },
      (_, i) => `<li class="product">
  <a href="/product/cashback-item-${i}/"><span class="onsale">-${10 + (i % 60)}%</span><img src="/img${i}.jpg"></a>
  <h2><a href="/product/cashback-item-${i}/">Cashback Item ${i}</a></h2>
  <span class="price"><del>RM ${(i + 1) * 150}.00</del> <ins>RM ${i * 100 + 50}.00</ins></span>
</li>`
    ).join("\n");

    // Padding to approximate the production ~559KB content length without
    // affecting product extraction — a realistic mega-promo page's own
    // scripts/tracking/translation blobs, never anything that resembles a
    // product card itself.
    const filler = "x".repeat(559_430 - (productCards.length + 4000));

    const html = `<!doctype html><html><head>
<title>Unwrap 100% S-Coin Cashback Joy</title>
<script>window.__cashbackFiller = "${filler}";</script>
</head><body>
<div class="hero-banner">Unwrap 100% S-Coin cashback joy this season!</div>
<ul class="products">
${productCards}
</ul>
</body></html>`;

    safeFetchTextMock.mockResolvedValue({ ok: true, text: html, url: CASHBACK_HUB_URL });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: null });

    const cashbackTarget = { discoveredPageId: "page-cashback", url: CASHBACK_HUB_URL, normalizedUrl: CASHBACK_HUB_URL };

    const startedAt = Date.now();
    const result = await checkDealWatchPage(CONTEXT, cashbackTarget);
    const durationMs = Date.now() - startedAt;

    expect(durationMs).toBeLessThan(3000);
    expect(result.status).toBe("baseline");
    if (result.status !== "baseline") return;
    expect(result.productsSeen).toBe(PRODUCT_COUNT);

    // No persisted payload — snapshot write, link registration, or discount
    // write-through — ever contains the raw HTML/filler text.
    const allMockCalls = [...saveWatchSnapshotMock.mock.calls, ...registerNewProductLinksMock.mock.calls, ...saveKnownDiscountPercentsMock.mock.calls];

    for (const call of allMockCalls) {
      const serialized = JSON.stringify(call);

      expect(serialized).not.toContain("<html");
      expect(serialized).not.toContain("<script");
      expect(serialized.length).toBeLessThan(10_000);
    }

    // The fingerprint itself is a short, fixed-length hash string — never a
    // serialized copy of the product array or the page content.
    const savedFingerprint = saveWatchSnapshotMock.mock.calls[0]?.[1]?.fingerprint as string;

    expect(typeof savedFingerprint).toBe("string");
    expect(savedFingerprint.length).toBeLessThan(20);

    // Never a false deal/watch write: not_watchable and error paths never fired.
    expect(markDiscoveredPageNotWatchableMock).not.toHaveBeenCalled();
    expect(markWatchPageCheckFailedMock).not.toHaveBeenCalled();
  });
});
