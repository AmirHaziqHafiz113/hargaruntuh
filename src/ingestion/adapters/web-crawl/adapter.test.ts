import { beforeEach, describe, expect, it, vi } from "vitest";

const { collectProductPreviewMock, collectProductPageChunkMock } = vi.hoisted(() => ({
  collectProductPreviewMock: vi.fn(),
  collectProductPageChunkMock: vi.fn(),
}));

vi.mock("./collector", () => ({
  collectProductPreview: collectProductPreviewMock,
  collectProductPageChunk: collectProductPageChunkMock,
}));

import { createWebCrawlAdapter } from "./adapter";
import type { NormalizedListing } from "../../types";

const TARGET = {
  dataSourceId: "source-1",
  hostname: "www.example.com",
  marketplaceSlug: "example-retailer",
  merchantName: "Example Retailer",
  externalMerchantId: "example-retailer",
};

function listing(overrides: Partial<NormalizedListing> = {}): NormalizedListing {
  return {
    marketplaceSlug: "example-retailer",
    externalProductId: "SKU-1",
    externalMerchantId: "example-retailer",
    merchantName: "Example Retailer",
    title: "Wireless Mouse",
    currentPrice: 99,
    currency: "MYR",
    productUrl: "https://www.example.com/product/wireless-mouse",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("createWebCrawlAdapter", () => {
  it("carries the given sourceSlug", () => {
    const adapter = createWebCrawlAdapter({ sourceSlug: "example-retailer-site", target: TARGET });

    expect(adapter.sourceSlug).toBe("example-retailer-site");
  });

  it("load() returns only items collector.ts marked ingestionReady with a listing", async () => {
    collectProductPreviewMock.mockResolvedValue({
      items: [
        { discoveredPageId: "p1", pageUrl: "u1", status: "ok", ingestionReady: true, listing: listing() },
        { discoveredPageId: "p2", pageUrl: "u2", status: "monitored", ingestionReady: false, listing: null },
        { discoveredPageId: "p3", pageUrl: "u3", status: "fetch_failed", ingestionReady: false, listing: null },
      ],
      totalEligiblePages: 3,
    });

    const adapter = createWebCrawlAdapter({ sourceSlug: "example-retailer-site", target: TARGET });
    const raw = await adapter.load();

    expect(raw).toHaveLength(1);
    expect(raw[0]).toMatchObject({ title: "Wireless Mouse" });
  });

  it("load() excludes a monitored (confirmed, no observable price) item even if it were somehow marked ingestionReady", async () => {
    // Defensive: ingestionReady already requires priceObservable in ingestion-gate.ts,
    // so a null listing here should never coexist with ingestionReady:true in practice —
    // this proves load() itself is also defensively guarded on `listing !== null`.
    collectProductPreviewMock.mockResolvedValue({
      items: [{ discoveredPageId: "p1", pageUrl: "u1", status: "monitored", ingestionReady: true, listing: null }],
      totalEligiblePages: 1,
    });

    const adapter = createWebCrawlAdapter({ sourceSlug: "example-retailer-site", target: TARGET });
    const raw = await adapter.load();

    expect(raw).toHaveLength(0);
  });

  it("normalize() passes through an already-valid NormalizedListing shape", () => {
    const adapter = createWebCrawlAdapter({ sourceSlug: "example-retailer-site", target: TARGET });
    const result = adapter.normalize(listing());

    expect(result).toMatchObject({ marketplaceSlug: "example-retailer", title: "Wireless Mouse", currentPrice: 99 });
  });

  it("normalize() throws for a shape missing required fields, matching every other adapter's own defensive guard", () => {
    const adapter = createWebCrawlAdapter({ sourceSlug: "example-retailer-site", target: TARGET });

    expect(() => adapter.normalize({ title: "Incomplete" })).toThrow();
  });

  it("load() excludes a merely PROBABLE product even when a listing was produced — isRetailerProductIngestionReady() requires CONFIRMED, never probable", async () => {
    collectProductPreviewMock.mockResolvedValue({
      items: [
        {
          discoveredPageId: "p1",
          pageUrl: "u1",
          status: "ok",
          // A probable (not confirmed) product with an observable price still
          // produces a listing at the collector level, but ingestion-gate.ts's
          // confirmedProduct check keeps ingestionReady false for it.
          ingestionReady: false,
          listing: listing({ title: "Maybe A Mouse" }),
        },
      ],
      totalEligiblePages: 1,
    });

    const adapter = createWebCrawlAdapter({ sourceSlug: "example-retailer-site", target: TARGET });
    const raw = await adapter.load();

    expect(raw).toHaveLength(0);
  });

  it("load() includes a ready item that is out of stock but still has an observable price (task item 9 — out-of-stock + price may ingest)", async () => {
    collectProductPreviewMock.mockResolvedValue({
      items: [
        {
          discoveredPageId: "p1",
          pageUrl: "u1",
          status: "ok",
          ingestionReady: true,
          listing: listing({ stockStatus: "out_of_stock" }),
        },
      ],
      totalEligiblePages: 1,
    });

    const adapter = createWebCrawlAdapter({ sourceSlug: "example-retailer-site", target: TARGET });
    const raw = await adapter.load();

    expect(raw).toHaveLength(1);
    expect(raw[0]).toMatchObject({ stockStatus: "out_of_stock", currentPrice: 99 });
  });
});

describe("createWebCrawlAdapter — chunk mode (resumable chunked website collection)", () => {
  it("calls collectProductPageChunk (not collectProductPreview) with the given cursor and chunkSize when options.chunk is set", async () => {
    collectProductPageChunkMock.mockResolvedValue({ items: [], totalEligiblePages: 12 });

    const adapter = createWebCrawlAdapter({
      sourceSlug: "example-retailer-site",
      target: TARGET,
      chunk: { cursor: 5, chunkSize: 5, progress: { pagesExamined: 0, totalEligiblePages: 0 } },
    });

    await adapter.load();

    expect(collectProductPageChunkMock).toHaveBeenCalledWith(TARGET, 5, 5);
    expect(collectProductPreviewMock).not.toHaveBeenCalled();
  });

  it("writes pagesExamined/totalEligiblePages into the caller-supplied progress sink after load() resolves", async () => {
    collectProductPageChunkMock.mockResolvedValue({
      items: [
        { discoveredPageId: "p1", pageUrl: "u1", status: "ok", ingestionReady: true, listing: listing() },
        { discoveredPageId: "p2", pageUrl: "u2", status: "monitored", ingestionReady: false, listing: null },
      ],
      totalEligiblePages: 12,
    });

    const chunk = { cursor: 0, chunkSize: 5, progress: { pagesExamined: 0, totalEligiblePages: 0 } };
    const adapter = createWebCrawlAdapter({ sourceSlug: "example-retailer-site", target: TARGET, chunk });

    await adapter.load();

    expect(chunk.progress).toEqual({ pagesExamined: 2, totalEligiblePages: 12 });
  });

  it("counts a fetch/extraction failure toward pagesExamined too (task item 11 — a broken page advances the cursor, never retried forever)", async () => {
    collectProductPageChunkMock.mockResolvedValue({
      items: [
        { discoveredPageId: "p1", pageUrl: "u1", status: "fetch_failed", ingestionReady: false, listing: null },
        { discoveredPageId: "p2", pageUrl: "u2", status: "extraction_failed", ingestionReady: false, listing: null },
      ],
      totalEligiblePages: 12,
    });

    const chunk = { cursor: 0, chunkSize: 5, progress: { pagesExamined: 0, totalEligiblePages: 0 } };
    const adapter = createWebCrawlAdapter({ sourceSlug: "example-retailer-site", target: TARGET, chunk });

    await adapter.load();

    expect(chunk.progress.pagesExamined).toBe(2);
  });

  it("still returns only ingestionReady items with a listing in chunk mode — the same filter as the full-batch path", async () => {
    collectProductPageChunkMock.mockResolvedValue({
      items: [
        { discoveredPageId: "p1", pageUrl: "u1", status: "ok", ingestionReady: true, listing: listing() },
        { discoveredPageId: "p2", pageUrl: "u2", status: "fetch_failed", ingestionReady: false, listing: null },
      ],
      totalEligiblePages: 2,
    });

    const adapter = createWebCrawlAdapter({
      sourceSlug: "example-retailer-site",
      target: TARGET,
      chunk: { cursor: 0, chunkSize: 5, progress: { pagesExamined: 0, totalEligiblePages: 0 } },
    });

    const raw = await adapter.load();

    expect(raw).toHaveLength(1);
  });
});
