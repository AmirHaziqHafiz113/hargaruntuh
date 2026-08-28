import { describe, expect, it } from "vitest";

import { derivePriceStateContext } from "./price-history-context";

describe("derivePriceStateContext — first observation never counts as a drop or a new low", () => {
  it("returns both null when there is exactly one observation (the current price itself)", () => {
    expect(derivePriceStateContext([{ price: 500 }], 500)).toEqual({
      previousDistinctPrice: null,
      priorAllTimeLow: null,
    });
  });

  it("returns both null when history is empty", () => {
    expect(derivePriceStateContext([], 500)).toEqual({ previousDistinctPrice: null, priorAllTimeLow: null });
  });

  it("returns both null when history does not yet reflect the current price at all", () => {
    expect(derivePriceStateContext([{ price: 700 }, { price: 800 }], 500)).toEqual({
      previousDistinctPrice: null,
      priorAllTimeLow: null,
    });
  });
});

describe("derivePriceStateContext — previousDistinctPrice", () => {
  it("finds the immediately preceding distinct price", () => {
    const observations = [{ price: 500 }, { price: 500 }, { price: 700 }, { price: 900 }];

    expect(derivePriceStateContext(observations, 500).previousDistinctPrice).toBe(700);
  });
});

describe("derivePriceStateContext — priorAllTimeLow excludes the current observation", () => {
  it("computes the minimum of everything OLDER than the current observation", () => {
    const observations = [{ price: 500 }, { price: 700 }, { price: 550 }, { price: 800 }];

    expect(derivePriceStateContext(observations, 500).priorAllTimeLow).toBe(550);
  });

  it("does not let a repeat of the same record price look like a NEW low", () => {
    // Price was 500 before, rose, and has now returned to exactly 500 again.
    const observations = [{ price: 500 }, { price: 700 }, { price: 500 }, { price: 800 }];

    const context = derivePriceStateContext(observations, 500);

    expect(context.priorAllTimeLow).toBe(500);
    expect(500 < (context.priorAllTimeLow as number)).toBe(false);
  });

  it("a genuinely new low is correctly below the prior minimum", () => {
    const observations = [{ price: 400 }, { price: 700 }, { price: 550 }, { price: 800 }];

    const context = derivePriceStateContext(observations, 400);

    expect(context.priorAllTimeLow).toBe(550);
    expect(400 < (context.priorAllTimeLow as number)).toBe(true);
  });
});
