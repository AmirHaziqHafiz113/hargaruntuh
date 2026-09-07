import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { classifyIdentityConfidence, fetchExistingCheapskitMarketObservations } from "./existing-data-provider";

function makeChain(finalResult: { data?: unknown; error?: unknown }) {
  const chain: Record<string, unknown> = {
    select: () => chain,
    ilike: () => chain,
    eq: () => chain,
    in: () => chain,
    limit: () => Promise.resolve(finalResult),
    then: (resolve: (value: unknown) => void) => resolve(finalResult),
  };

  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("classifyIdentityConfidence", () => {
  it("HIGH when both brand and model are mentioned", () => {
    expect(classifyIdentityConfidence("Razer BlackShark V2 X Gaming Headset", { brand: "razer", model: "blackshark v2 x" })).toBe("HIGH");
  });

  it("MEDIUM when only the brand matches", () => {
    expect(classifyIdentityConfidence("Razer Viper Mini Gaming Mouse", { brand: "razer", model: "blackshark v2 x" })).toBe("MEDIUM");
  });

  it("LOW when the brand does not even match — never compares unrelated products", () => {
    expect(classifyIdentityConfidence("Logitech G102 Mouse", { brand: "razer", model: "blackshark v2 x" })).toBe("LOW");
  });

  it("J: LOW when the candidate mentions a conflicting variant", () => {
    expect(
      classifyIdentityConfidence("Razer BlackShark V2 X White Gaming Headset", { brand: "razer", model: "blackshark v2 x", variant: "black" })
    ).toBe("LOW");
  });

  it("does not penalize a candidate with no variant mentioned at all", () => {
    expect(
      classifyIdentityConfidence("Razer BlackShark V2 X Gaming Headset", { brand: "razer", model: "blackshark v2 x", variant: "black" })
    ).toBe("HIGH");
  });
});

describe("fetchExistingCheapskitMarketObservations", () => {
  it("returns no observations without a brand to search for", async () => {
    const result = await fetchExistingCheapskitMarketObservations({ brand: null, model: null });

    expect(result).toEqual({ observations: [] });
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("maps matching, non-Shopee, in-stock listings to observations with the correct source type", async () => {
    fromSpy
      .mockReturnValueOnce(makeChain({ data: [{ id: "prod-1", name: "Razer BlackShark V2 X Gaming Headset" }], error: null }))
      .mockReturnValueOnce(
        makeChain({
          data: [
            {
              product_id: "prod-1",
              current_price: 299,
              original_price: 349,
              product_url: "https://retailer.my/product",
              stock_status: "in_stock",
              updated_at: "2026-01-01T00:00:00.000Z",
              marketplace: { slug: "lazada", name: "Lazada Malaysia" },
              merchant: { name: "Official Razer Store", is_official: true },
            },
          ],
          error: null,
        })
      );

    const result = await fetchExistingCheapskitMarketObservations({ brand: "razer", model: "blackshark v2 x" });

    expect(result.observations).toEqual([
      {
        merchantName: "Official Razer Store",
        productTitle: "Razer BlackShark V2 X Gaming Headset",
        url: "https://retailer.my/product",
        price: 299,
        availability: "in_stock",
        sourceType: "AUTHORIZED_RETAILER",
        observedAt: "2026-01-01T00:00:00.000Z",
        identityConfidence: "HIGH",
      },
    ]);
  });

  it("excludes Shopee's own marketplace from the results — independent sources only", async () => {
    fromSpy
      .mockReturnValueOnce(makeChain({ data: [{ id: "prod-1", name: "Razer BlackShark V2 X" }], error: null }))
      .mockReturnValueOnce(
        makeChain({
          data: [
            {
              product_id: "prod-1",
              current_price: 90,
              original_price: null,
              product_url: "https://shopee.com.my/other-seller",
              stock_status: "in_stock",
              updated_at: "2026-01-01T00:00:00.000Z",
              marketplace: { slug: "shopee", name: "Shopee Malaysia" },
              merchant: { name: "Some Shopee Seller", is_official: false },
            },
          ],
          error: null,
        })
      );

    const result = await fetchExistingCheapskitMarketObservations({ brand: "razer", model: "blackshark v2 x" });

    expect(result.observations).toEqual([]);
  });

  it("never fetches listings for a LOW-confidence (unrelated) product match", async () => {
    fromSpy.mockReturnValueOnce(makeChain({ data: [{ id: "prod-1", name: "Logitech G102 Mouse" }], error: null }));

    const result = await fetchExistingCheapskitMarketObservations({ brand: "razer", model: "blackshark v2 x" });

    expect(result).toEqual({ observations: [] });
    expect(fromSpy).toHaveBeenCalledTimes(1);
  });

  it("fails open (returns no observations) when the product query errors", async () => {
    fromSpy.mockReturnValueOnce(makeChain({ data: null, error: { message: "boom" } }));

    const result = await fetchExistingCheapskitMarketObservations({ brand: "razer", model: "blackshark v2 x" });

    expect(result).toEqual({ observations: [] });
  });

  // H (task section 18): a listing with no source URL is never returned as an observation.
  it("H: excludes a listing with no source URL — no source URL means the price is never usable", async () => {
    fromSpy
      .mockReturnValueOnce(makeChain({ data: [{ id: "prod-1", name: "Razer BlackShark V2 X" }], error: null }))
      .mockReturnValueOnce(
        makeChain({
          data: [
            {
              product_id: "prod-1",
              current_price: 299,
              product_url: "",
              stock_status: "in_stock",
              updated_at: "2026-01-01T00:00:00.000Z",
              marketplace: { slug: "lazada", name: "Lazada Malaysia" },
              merchant: { name: "Official Razer Store", is_official: true },
            },
          ],
          error: null,
        })
      );

    const result = await fetchExistingCheapskitMarketObservations({ brand: "razer", model: "blackshark v2 x" });

    expect(result.observations).toEqual([]);
  });
});
