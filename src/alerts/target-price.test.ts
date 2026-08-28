import { describe, expect, it } from "vitest";

import { describeTargetPriceStatus, validateTargetPrice } from "./target-price";

describe("validateTargetPrice", () => {
  it("accepts a positive number", () => {
    expect(validateTargetPrice(599)).toEqual({ ok: true, targetPrice: 599 });
  });

  it("accepts a small positive decimal", () => {
    expect(validateTargetPrice(0.5)).toEqual({ ok: true, targetPrice: 0.5 });
  });

  it("rejects exactly zero", () => {
    expect(validateTargetPrice(0).ok).toBe(false);
  });

  it("rejects a negative number", () => {
    expect(validateTargetPrice(-10).ok).toBe(false);
  });

  it("rejects NaN", () => {
    expect(validateTargetPrice(Number.NaN).ok).toBe(false);
  });

  it("rejects Infinity", () => {
    expect(validateTargetPrice(Number.POSITIVE_INFINITY).ok).toBe(false);
  });
});

describe("describeTargetPriceStatus — target may be below or equal to current price", () => {
  it("reports alreadyMet when the current price is below the target", () => {
    expect(describeTargetPriceStatus(600, 500)).toEqual({ alreadyMet: true });
  });

  it("reports alreadyMet when the current price exactly equals the target", () => {
    expect(describeTargetPriceStatus(600, 600)).toEqual({ alreadyMet: true });
  });

  it("reports not alreadyMet when the current price is above the target", () => {
    expect(describeTargetPriceStatus(600, 700)).toEqual({ alreadyMet: false });
  });
});
