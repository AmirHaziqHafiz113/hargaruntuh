import { describe, expect, it } from "vitest";

import { hasDealPriceStateChanged, type PriceState } from "./price-state";

describe("hasDealPriceStateChanged — no prior snapshot", () => {
  it("is true when there is no previous snapshot at all (first-ever candidate)", () => {
    expect(hasDealPriceStateChanged({ currentPrice: 649, referencePrice: 899 }, null)).toBe(true);
  });
});

describe("hasDealPriceStateChanged — reactivated deal, unchanged price state", () => {
  it("is false when current and reference price both match the previous snapshot exactly", () => {
    const state: PriceState = { currentPrice: 649, referencePrice: 899 };

    expect(hasDealPriceStateChanged(state, { ...state })).toBe(false);
  });

  it("is false when both current and reference price are unchanged, including a null reference price", () => {
    const state: PriceState = { currentPrice: 649, referencePrice: null };

    expect(hasDealPriceStateChanged(state, { ...state })).toBe(false);
  });
});

describe("hasDealPriceStateChanged — genuinely new price state", () => {
  it("is true when currentPrice differs from the snapshot", () => {
    expect(hasDealPriceStateChanged({ currentPrice: 599, referencePrice: 899 }, { currentPrice: 649, referencePrice: 899 })).toBe(
      true
    );
  });

  it("is true when referencePrice differs from the snapshot", () => {
    expect(hasDealPriceStateChanged({ currentPrice: 649, referencePrice: 950 }, { currentPrice: 649, referencePrice: 899 })).toBe(
      true
    );
  });

  it("is true when the snapshot had a reference price and the live state does not (or vice versa)", () => {
    expect(hasDealPriceStateChanged({ currentPrice: 649, referencePrice: null }, { currentPrice: 649, referencePrice: 899 })).toBe(
      true
    );
    expect(hasDealPriceStateChanged({ currentPrice: 649, referencePrice: 899 }, { currentPrice: 649, referencePrice: null })).toBe(
      true
    );
  });

  it("never depends on time — no clock/now input exists on this function's signature", () => {
    expect(hasDealPriceStateChanged.length).toBe(2);
  });
});
