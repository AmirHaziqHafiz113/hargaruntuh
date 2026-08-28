import { describe, expect, it } from "vitest";

import { evaluatePriceAlert } from "./evaluation";
import type { AlertEvaluationInput, PriceStateContext } from "./types";

function price(overrides: Partial<PriceStateContext> = {}): PriceStateContext {
  return { currentPrice: 500, previousDistinctPrice: 600, priorAllTimeLow: 550, ...overrides };
}

describe("evaluatePriceAlert — target_price trigger", () => {
  const input: AlertEvaluationInput = { triggerMode: "target_price", targetPrice: 500 };

  it("triggers when currentPrice is below the target", () => {
    const verdict = evaluatePriceAlert(input, price({ currentPrice: 499 }));

    expect(verdict).toEqual({
      triggered: true,
      eventType: "target_price",
      reason: expect.stringContaining("at or below"),
    });
  });

  it("triggers when currentPrice exactly equals the target", () => {
    expect(evaluatePriceAlert(input, price({ currentPrice: 500 })).triggered).toBe(true);
  });

  it("does not trigger when currentPrice is above the target", () => {
    expect(evaluatePriceAlert(input, price({ currentPrice: 501 })).triggered).toBe(false);
  });

  it("can trigger on a listing's very first observation — target_price needs no history", () => {
    const verdict = evaluatePriceAlert(input, {
      currentPrice: 400,
      previousDistinctPrice: null,
      priorAllTimeLow: null,
    });

    expect(verdict.triggered).toBe(true);
  });
});

describe("evaluatePriceAlert — any_price_drop trigger", () => {
  const input: AlertEvaluationInput = { triggerMode: "any_price_drop", targetPrice: null };

  it("triggers when currentPrice is genuinely lower than the previous distinct price", () => {
    const verdict = evaluatePriceAlert(input, price({ currentPrice: 500, previousDistinctPrice: 600 }));

    expect(verdict.triggered).toBe(true);
    expect(verdict.eventType).toBe("any_price_drop");
  });

  it("does NOT trigger on the first observation ever — no previous price to compare against", () => {
    const verdict = evaluatePriceAlert(input, {
      currentPrice: 500,
      previousDistinctPrice: null,
      priorAllTimeLow: null,
    });

    expect(verdict.triggered).toBe(false);
    expect(verdict.reason).toMatch(/first observed/i);
  });

  it("does NOT trigger when the price repeats the same previous distinct price", () => {
    const verdict = evaluatePriceAlert(input, price({ currentPrice: 600, previousDistinctPrice: 600 }));

    expect(verdict.triggered).toBe(false);
  });

  it("does NOT trigger when the price went up", () => {
    expect(evaluatePriceAlert(input, price({ currentPrice: 700, previousDistinctPrice: 600 })).triggered).toBe(
      false
    );
  });
});

describe("evaluatePriceAlert — new_all_time_low trigger", () => {
  const input: AlertEvaluationInput = { triggerMode: "new_all_time_low", targetPrice: null };

  it("triggers when currentPrice is strictly below the prior all-time low", () => {
    const verdict = evaluatePriceAlert(input, price({ currentPrice: 400, priorAllTimeLow: 450 }));

    expect(verdict.triggered).toBe(true);
    expect(verdict.eventType).toBe("new_all_time_low");
  });

  it("does NOT trigger on the first observation ever — no prior low to compare against", () => {
    const verdict = evaluatePriceAlert(input, {
      currentPrice: 400,
      previousDistinctPrice: null,
      priorAllTimeLow: null,
    });

    expect(verdict.triggered).toBe(false);
    expect(verdict.reason).toMatch(/first observed/i);
  });

  it("does NOT trigger when currentPrice merely EQUALS the prior all-time low (not a NEW low)", () => {
    expect(evaluatePriceAlert(input, price({ currentPrice: 450, priorAllTimeLow: 450 })).triggered).toBe(false);
  });

  it("does NOT trigger when currentPrice is above the prior all-time low", () => {
    expect(evaluatePriceAlert(input, price({ currentPrice: 500, priorAllTimeLow: 450 })).triggered).toBe(false);
  });
});

describe("evaluatePriceAlert — repeated same price never triggers a drop or new-low alert", () => {
  it("any_price_drop: unchanged price does not trigger", () => {
    const input: AlertEvaluationInput = { triggerMode: "any_price_drop", targetPrice: null };

    expect(evaluatePriceAlert(input, price({ currentPrice: 600, previousDistinctPrice: 600 })).triggered).toBe(
      false
    );
  });

  it("new_all_time_low: price equal to the existing low does not trigger", () => {
    const input: AlertEvaluationInput = { triggerMode: "new_all_time_low", targetPrice: null };

    expect(evaluatePriceAlert(input, price({ currentPrice: 550, priorAllTimeLow: 550 })).triggered).toBe(false);
  });
});
