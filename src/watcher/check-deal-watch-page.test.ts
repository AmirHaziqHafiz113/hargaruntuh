import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  safeFetchTextMock,
  loadWatchSnapshotMock,
  saveWatchSnapshotMock,
  loadKnownProductUrlsMock,
  registerNewProductLinksMock,
} = vi.hoisted(() => ({
  safeFetchTextMock: vi.fn(),
  loadWatchSnapshotMock: vi.fn(),
  saveWatchSnapshotMock: vi.fn(),
  loadKnownProductUrlsMock: vi.fn(),
  registerNewProductLinksMock: vi.fn(),
}));

vi.mock("@/ingestion/adapters/web-crawl/discovery/fetch", () => ({ safeFetchText: safeFetchTextMock }));
vi.mock("./watch-page-repository", () => ({
  loadWatchSnapshot: loadWatchSnapshotMock,
  saveWatchSnapshot: saveWatchSnapshotMock,
  loadKnownProductUrls: loadKnownProductUrlsMock,
  registerNewProductLinks: registerNewProductLinksMock,
}));

import { checkDealWatchPage } from "./check-deal-watch-page";
import { computeWatchFingerprint } from "./fingerprint";
import type { DealWatchRetailerContext, WatchTarget } from "./types";
import { extractDealPageProductLinks } from "./watch-page-links";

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

const HTML_WITH_ONE_PRODUCT = `<a href="/product/widget-1">Widget 1</a>`;
const HTML_WITH_TWO_PRODUCTS = `<a href="/product/widget-1">Widget 1</a><a href="/product/widget-2">Widget 2</a>`;

function fingerprintOf(html: string): string {
  return computeWatchFingerprint(extractDealPageProductLinks(html, TARGET.normalizedUrl, CONTEXT.hostname));
}

beforeEach(() => {
  vi.clearAllMocks();
  registerNewProductLinksMock.mockResolvedValue({ inserted: 0, updated: 0 });
});

describe("checkDealWatchPage — first-run baseline (task item 5)", () => {
  it("a page with no prior snapshot establishes a baseline, never a 'changed' delta", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, text: HTML_WITH_TWO_PRODUCTS, url: TARGET.normalizedUrl });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: null });

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result).toEqual({ status: "baseline", watchUrl: TARGET.normalizedUrl, productCount: 2 });
    // Deal-storm prevention: loadKnownProductUrls (the "what's genuinely
    // new" diff) is never even consulted on a baseline check — nothing on
    // the page is ever surfaced as a candidate.
    expect(loadKnownProductUrlsMock).not.toHaveBeenCalled();
  });

  it("registers every found link as the baseline (so future checks see them as already-known)", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, text: HTML_WITH_TWO_PRODUCTS, url: TARGET.normalizedUrl });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: null });

    await checkDealWatchPage(CONTEXT, TARGET);

    expect(registerNewProductLinksMock).toHaveBeenCalledWith("source-1", "www.example.com", TARGET.normalizedUrl, [
      "https://www.example.com/product/widget-1",
      "https://www.example.com/product/widget-2",
    ]);
  });

  it("saves the fingerprint on the baseline check, so the NEXT check is a normal unchanged/changed comparison", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, text: HTML_WITH_ONE_PRODUCT, url: TARGET.normalizedUrl });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: null });

    await checkDealWatchPage(CONTEXT, TARGET);

    expect(saveWatchSnapshotMock).toHaveBeenCalledWith("page-1", { fingerprint: fingerprintOf(HTML_WITH_ONE_PRODUCT), changed: true });
  });

  it("a baseline page with zero product links registers nothing but still saves a fingerprint", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, text: "<html><body>no products</body></html>", url: TARGET.normalizedUrl });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: null });

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result).toEqual({ status: "baseline", watchUrl: TARGET.normalizedUrl, productCount: 0 });
    expect(registerNewProductLinksMock).not.toHaveBeenCalled();
  });
});

describe("checkDealWatchPage — unchanged deal page (task item 3/14)", () => {
  it("does not inspect individual products and finishes with 'unchanged' when the fingerprint matches", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, text: HTML_WITH_ONE_PRODUCT, url: TARGET.normalizedUrl });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: fingerprintOf(HTML_WITH_ONE_PRODUCT) } });

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result).toEqual({ status: "unchanged", watchUrl: TARGET.normalizedUrl });
    expect(loadKnownProductUrlsMock).not.toHaveBeenCalled();
    expect(registerNewProductLinksMock).not.toHaveBeenCalled();
  });

  it("still advances last_checked_at (via saveWatchSnapshot) even when unchanged", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, text: HTML_WITH_ONE_PRODUCT, url: TARGET.normalizedUrl });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: fingerprintOf(HTML_WITH_ONE_PRODUCT) } });

    await checkDealWatchPage(CONTEXT, TARGET);

    expect(saveWatchSnapshotMock).toHaveBeenCalledWith("page-1", expect.objectContaining({ changed: false }));
  });
});

describe("checkDealWatchPage — changed deal page: only changed/new products inspected (task item 3/14)", () => {
  it("a newly-added product is detected and returned as a candidate", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, text: HTML_WITH_TWO_PRODUCTS, url: TARGET.normalizedUrl });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: "stale-fingerprint" } });
    loadKnownProductUrlsMock.mockResolvedValue(new Set(["https://www.example.com/product/widget-1"]));

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result).toEqual({
      status: "changed",
      watchUrl: TARGET.normalizedUrl,
      newProductUrls: ["https://www.example.com/product/widget-2"],
    });
    expect(registerNewProductLinksMock).toHaveBeenCalledWith(
      "source-1",
      "www.example.com",
      TARGET.normalizedUrl,
      ["https://www.example.com/product/widget-2"]
    );
  });

  it("a duplicate, already-known candidate is ignored — never re-fetched (task item 14)", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, text: HTML_WITH_ONE_PRODUCT, url: TARGET.normalizedUrl });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: "stale-fingerprint" } });
    loadKnownProductUrlsMock.mockResolvedValue(new Set(["https://www.example.com/product/widget-1"]));

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result).toEqual({ status: "changed", watchUrl: TARGET.normalizedUrl, newProductUrls: [] });
    expect(registerNewProductLinksMock).not.toHaveBeenCalled();
  });

  it("a removed product is handled safely — no crash, simply absent from the new-link diff (task item 14)", async () => {
    // The page used to list widget-1 and widget-2; widget-2 is gone now.
    safeFetchTextMock.mockResolvedValue({ ok: true, text: HTML_WITH_ONE_PRODUCT, url: TARGET.normalizedUrl });
    loadWatchSnapshotMock.mockResolvedValue({ status: "ok", snapshot: { fingerprint: "stale-fingerprint-from-when-both-existed" } });
    loadKnownProductUrlsMock.mockResolvedValue(
      new Set(["https://www.example.com/product/widget-1", "https://www.example.com/product/widget-2"])
    );

    await expect(checkDealWatchPage(CONTEXT, TARGET)).resolves.toEqual({
      status: "changed",
      watchUrl: TARGET.normalizedUrl,
      newProductUrls: [],
    });
  });
});

describe("checkDealWatchPage — failure isolation (task item 6)", () => {
  it("a fetch failure (timeout) returns a typed error and never touches the snapshot", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: false, reason: "timeout" });

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result).toEqual({ status: "error", watchUrl: TARGET.normalizedUrl, reason: "timeout" });
    expect(loadWatchSnapshotMock).not.toHaveBeenCalled();
    expect(saveWatchSnapshotMock).not.toHaveBeenCalled();
  });

  it("a fetch failure (network error) leaves the previous fingerprint untouched — same non-write path as timeout", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: false, reason: "network_error" });

    await checkDealWatchPage(CONTEXT, TARGET);

    expect(saveWatchSnapshotMock).not.toHaveBeenCalled();
    expect(registerNewProductLinksMock).not.toHaveBeenCalled();
  });

  it("a snapshot-lookup failure returns an error and never proceeds to diff/register anything", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, text: HTML_WITH_TWO_PRODUCTS, url: TARGET.normalizedUrl });
    loadWatchSnapshotMock.mockResolvedValue({ status: "error" });

    const result = await checkDealWatchPage(CONTEXT, TARGET);

    expect(result).toEqual({ status: "error", watchUrl: TARGET.normalizedUrl, reason: "snapshot_lookup_failed" });
    expect(saveWatchSnapshotMock).not.toHaveBeenCalled();
    expect(loadKnownProductUrlsMock).not.toHaveBeenCalled();
  });

  it("never throws, even if an unexpected internal error occurs", async () => {
    safeFetchTextMock.mockRejectedValue(new Error("boom"));

    await expect(checkDealWatchPage(CONTEXT, TARGET)).resolves.toEqual({
      status: "error",
      watchUrl: TARGET.normalizedUrl,
      reason: "unexpected_error",
    });
  });
});
