import { beforeEach, describe, expect, it, vi } from "vitest";

const { loadKnownListingPricesMock } = vi.hoisted(() => ({ loadKnownListingPricesMock: vi.fn() }));

vi.mock("./known-listing-prices", () => ({ loadKnownListingPrices: loadKnownListingPricesMock }));

import { findPriceChangedUrls } from "./determine-inspection-targets";
import type { WatchProductSignal } from "./types";

function signal(overrides: Partial<WatchProductSignal> = {}): WatchProductSignal {
  return {
    url: "https://www.example.com/product/samsung-tv",
    title: "Samsung TV",
    currentPrice: 1499,
    referencePrice: null,
    availability: "in_stock",
    discountPercent: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("findPriceChangedUrls — task item 7B / item 8's core scenario", () => {
  it("known URL with a price drop is reported as changed", async () => {
    loadKnownListingPricesMock.mockResolvedValue(new Map([["https://www.example.com/product/samsung-tv", 1999]]));

    const result = await findPriceChangedUrls([signal({ currentPrice: 1499 })], []);

    expect(result).toEqual(["https://www.example.com/product/samsung-tv"]);
  });

  it("known URL with an unchanged price is NOT reported (task item 14: not inspected)", async () => {
    loadKnownListingPricesMock.mockResolvedValue(new Map([["https://www.example.com/product/samsung-tv", 1499]]));

    const result = await findPriceChangedUrls([signal({ currentPrice: 1499 })], []);

    expect(result).toEqual([]);
  });

  it("excludes URLs already reported as new — 7A takes precedence over 7B for the same URL", async () => {
    loadKnownListingPricesMock.mockResolvedValue(new Map());

    await findPriceChangedUrls([signal({ currentPrice: 1499 })], ["https://www.example.com/product/samsung-tv"]);

    expect(loadKnownListingPricesMock).toHaveBeenCalledWith([]);
  });

  it("a URL with no observed price is never treated as a price change", async () => {
    loadKnownListingPricesMock.mockResolvedValue(new Map());

    const result = await findPriceChangedUrls([signal({ currentPrice: null })], []);

    expect(result).toEqual([]);
    expect(loadKnownListingPricesMock).toHaveBeenCalledWith([]);
  });

  it("a URL Cheapskit has never ingested before (no stored price at all) is not reported as changed", async () => {
    loadKnownListingPricesMock.mockResolvedValue(new Map());

    const result = await findPriceChangedUrls([signal({ currentPrice: 1499 })], []);

    expect(result).toEqual([]);
  });
});
