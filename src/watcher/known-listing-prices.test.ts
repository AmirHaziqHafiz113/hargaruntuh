import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { loadKnownListingPrices } from "./known-listing-prices";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("loadKnownListingPrices", () => {
  it("returns an empty map without querying for an empty input", async () => {
    await expect(loadKnownListingPrices([])).resolves.toEqual(new Map());
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("maps product_url to current_price", async () => {
    fromSpy.mockReturnValue({
      select: () => ({
        in: () =>
          Promise.resolve({
            data: [{ product_url: "https://www.example.com/product/samsung-tv", current_price: 1999 }],
            error: null,
          }),
      }),
    });

    const result = await loadKnownListingPrices(["https://www.example.com/product/samsung-tv"]);

    expect(result).toEqual(new Map([["https://www.example.com/product/samsung-tv", 1999]]));
  });

  it("degrades to an empty map on a query error, never throws", async () => {
    fromSpy.mockReturnValue({ select: () => ({ in: () => Promise.resolve({ data: null, error: { message: "boom" } }) }) });

    await expect(loadKnownListingPrices(["https://www.example.com/product/a"])).resolves.toEqual(new Map());
  });
});
