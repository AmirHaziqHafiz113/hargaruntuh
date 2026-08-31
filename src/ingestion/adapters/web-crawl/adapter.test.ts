import { beforeEach, describe, expect, it, vi } from "vitest";

const { collectProductPreviewMock } = vi.hoisted(() => ({ collectProductPreviewMock: vi.fn() }));

vi.mock("./collector", () => ({ collectProductPreview: collectProductPreviewMock }));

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
