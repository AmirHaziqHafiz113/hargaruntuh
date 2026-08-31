import { describe, expect, it } from "vitest";

import { isRetailerProductIngestionReady, type IngestionReadinessInput } from "./ingestion-gate";

function input(overrides: Partial<IngestionReadinessInput> = {}): IngestionReadinessInput {
  return {
    confirmedProduct: true,
    priceObservable: true,
    hasStableIdentity: true,
    currency: "MYR",
    productUrl: "https://www.example.com/product/widget",
    ...overrides,
  };
}

describe("isRetailerProductIngestionReady", () => {
  it("is ready when every requirement is met", () => {
    expect(isRetailerProductIngestionReady(input())).toBe(true);
  });

  it("requires confirmedProduct — a merely probable product is never ready", () => {
    expect(isRetailerProductIngestionReady(input({ confirmedProduct: false }))).toBe(false);
  });

  it("requires priceObservable — a confirmed product with no observable price is never ready", () => {
    expect(isRetailerProductIngestionReady(input({ priceObservable: false }))).toBe(false);
  });

  it("requires a stable identity", () => {
    expect(isRetailerProductIngestionReady(input({ hasStableIdentity: false }))).toBe(false);
  });

  it("requires a plausible ISO 4217 currency code", () => {
    expect(isRetailerProductIngestionReady(input({ currency: "myr" }))).toBe(false);
    expect(isRetailerProductIngestionReady(input({ currency: "M" }))).toBe(false);
    expect(isRetailerProductIngestionReady(input({ currency: "" }))).toBe(false);
  });

  it("requires a safe http(s) product URL", () => {
    expect(isRetailerProductIngestionReady(input({ productUrl: "javascript:alert(1)" }))).toBe(false);
    expect(isRetailerProductIngestionReady(input({ productUrl: "not a url" }))).toBe(false);
  });
});
