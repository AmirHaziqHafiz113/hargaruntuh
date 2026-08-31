import { describe, expect, it } from "vitest";

import { assessPriceObservability, type PriceFacts } from "./price";

function facts(overrides: Partial<PriceFacts> = {}): PriceFacts {
  return {
    currentPrice: null,
    priceFieldPresentButUnparseable: false,
    referencePrice: null,
    currency: "MYR",
    availability: "unknown",
    ...overrides,
  };
}

describe("assessPriceObservability", () => {
  it("is observable when a valid current price was found", () => {
    const result = assessPriceObservability(facts({ currentPrice: 99 }));

    expect(result).toEqual({
      status: "observable",
      priceObservable: true,
      currentPrice: 99,
      referencePrice: null,
      currency: "MYR",
      priceReason: expect.any(String),
    });
  });

  it("is unavailable, not a failure, when the product is out of stock and no price exists", () => {
    const result = assessPriceObservability(facts({ availability: "out_of_stock" }));

    expect(result.status).toBe("unavailable");
    expect(result.priceObservable).toBe(false);
    expect(result.currentPrice).toBeNull();
  });

  it("is unavailable when there is simply no price evidence at all", () => {
    const result = assessPriceObservability(facts());

    expect(result.status).toBe("unavailable");
    expect(result.priceObservable).toBe(false);
  });

  it("is ambiguous when a price field existed but could not be parsed", () => {
    const result = assessPriceObservability(facts({ priceFieldPresentButUnparseable: true }));

    expect(result.status).toBe("ambiguous");
    expect(result.priceObservable).toBe(false);
  });

  it("prefers out_of_stock unavailability over ambiguous when both apply", () => {
    const result = assessPriceObservability(facts({ availability: "out_of_stock", priceFieldPresentButUnparseable: true }));

    expect(result.status).toBe("unavailable");
  });

  it("never fabricates a price — currentPrice stays null whenever status is not observable", () => {
    for (const input of [facts(), facts({ availability: "out_of_stock" }), facts({ priceFieldPresentButUnparseable: true })]) {
      const result = assessPriceObservability(input);

      expect(result.currentPrice).toBeNull();
    }
  });

  it("carries the reference price through regardless of current-price status", () => {
    const result = assessPriceObservability(facts({ availability: "out_of_stock", referencePrice: 129 }));

    expect(result.referencePrice).toBe(129);
  });
});
